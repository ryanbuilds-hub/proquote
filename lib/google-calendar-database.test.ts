import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { encryptCalendarCredential } from "./calendar-credentials";
import type { Database } from "./database.types";
import { createGoogleCalendarEvents } from "./google-calendar-events";
import { readIcloudEventData } from "./icloud-event-data";
import { runGoogleWorker } from "./google-calendar-worker";

const business = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const other = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const job = "11111111-1111-1111-1111-111111111111";
const lease = "22222222-2222-2222-2222-222222222222";

test("Google migration works alongside iCloud and enforces business access, leases and visit state", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.businesses (id uuid primary key, owner_id uuid, is_suspended boolean not null default false);
      create table public.subscriptions (business_id uuid primary key, status text not null);
      create table public.platform_owner (singleton boolean primary key, user_id uuid not null);
      create table public.clients (id uuid primary key, business_id uuid not null, name text not null);
      create table public.quotes (id uuid primary key, business_id uuid not null, client_id uuid, quote_number text not null, description text not null);
      create table public.scheduled_jobs (
        id uuid primary key, business_id uuid not null references public.businesses(id),
        quote_id uuid not null references public.quotes(id),
        scheduled_date date not null, scheduled_time time not null, status text not null,
        updated_at timestamptz not null default now()
      );
      create function public.set_updated_at() returns trigger language plpgsql as $$
      begin new.updated_at := now(); return new; end $$;
      create trigger scheduled_jobs_set_updated_at before update on public.scheduled_jobs
        for each row execute function public.set_updated_at();
    `);
    await db.exec(await readFile("supabase/migrations/20261216000000_add_icloud_calendar_sync.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/20261216170000_add_google_calendar_sync.sql", "utf8"));
    await db.exec(`
      insert into public.businesses(id, owner_id) values
        ('${business}', '99999999-9999-9999-9999-999999999999'),
        ('${other}', '88888888-8888-8888-8888-888888888888');
      insert into public.subscriptions values ('${business}', 'active'), ('${other}', 'inactive');
      insert into public.google_calendar_connections(business_id, credential_ciphertext, calendar_id, sync_status) values
        ('${business}', 'encrypted', 'calendar@example.com', 'connected'),
        ('${other}', 'encrypted', 'other@example.com', 'connected');
      insert into public.quotes(id, business_id, quote_number, description)
        values ('44444444-4444-4444-4444-444444444444', '${business}', 'Q1', 'Repair');
      insert into public.scheduled_jobs(id, business_id, quote_id, scheduled_date, scheduled_time, status)
        values ('${job}', '${business}', '44444444-4444-4444-4444-444444444444', '2026-07-01', '09:30', 'scheduled');
    `);
    const claimed = await db.query<{ business_id: string }>("select business_id from public.claim_google_calendar_work($1)", [lease]);
    assert.deepEqual(claimed.rows.map((row) => row.business_id), [business]);
    const ensure = async (tenant: string, token: string) => (await db.query<{ added: boolean }>(
      "select public.ensure_google_visit_link($1,$2,$3) as added", [tenant, job, token],
    )).rows[0].added;
    assert.equal(await ensure(other, lease), false);
    assert.equal(await ensure(business, lease), true);
    const link = (await db.query<{ event_id: string }>("select event_id from public.google_calendar_events where business_id = $1", [business])).rows[0];
    assert.match(link.event_id, /^[0-9a-f]{32}$/);
    const revision = (await db.query<{ updated_at: Date }>("select updated_at from public.scheduled_jobs where id = $1", [job])).rows[0].updated_at;
    const apply = async (status: string, op: string, date: string, time: string, etag: string | null) =>
      (await db.query<{ applied: boolean }>(
        "select public.apply_google_visit_operation($1,$2,$3,$4,$5,$6,$7,$8,$9,null) as applied",
        [business, job, lease, revision, status, op, date, time, etag],
      )).rows[0].applied;
    assert.equal(await apply("pending", "stage", "2026-07-01", "09:30", null), true);
    assert.equal(await apply("creating", "save", "2026-07-01", "09:30", '"v1"'), true);
    await db.query("update public.subscriptions set status = 'canceled' where business_id = $1", [business]);
    assert.equal(await apply("synced", "update", "2026-07-02", "10:00", '"v2"'), false);
    await db.query("update public.subscriptions set status = 'active' where business_id = $1", [business]);
    assert.equal(await apply("synced", "update", "2026-07-02", "10:00", '"v2"'), true);
    assert.equal(await apply("synced", "update", "2026-07-03", "10:00", '"v3"'), false);
    await db.exec("set role authenticated");
    await assert.rejects(() => db.query("select * from public.google_calendar_connections"));
    await assert.rejects(() => db.query("select * from public.claim_google_calendar_work($1)", [lease]));
    await db.exec("reset role");

    const key = "a".repeat(64);
    const encrypted = encryptCalendarCredential(JSON.stringify({ refreshToken: "test-refresh-token" }), key, business, "google");
    await db.query(`update public.google_calendar_connections
      set credential_ciphertext = $1, lease_token = null, lease_until = null, next_attempt_at = now()
      where business_id = $2`, [encrypted, business]);
    const rpcFetch: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      const requestUrl = new URL(request.url);
      if (request.method === "GET" && requestUrl.pathname.endsWith("/google_calendar_events")) {
        const rows = await db.query(
          "select event_id from public.google_calendar_events where business_id = $1 and scheduled_job_id = $2",
          [requestUrl.searchParams.get("business_id")?.replace("eq.", ""),
            requestUrl.searchParams.get("scheduled_job_id")?.replace("eq.", "")],
        );
        return Response.json(rows.rows);
      }
      const name = requestUrl.pathname.split("/").pop();
      const params = await request.json() as Record<string, string | boolean | null>;
      const common = [params.p_business_id, params.p_lease_token];
      let data: unknown;
      switch (name) {
        case "claim_google_calendar_work":
          data = (await db.query("select * from public.claim_google_calendar_work($1)", [params.p_lease_token])).rows;
          break;
        case "fetch_google_calendar_work":
          data = (await db.query<{ scheduled_date: string | Date; last_synced_date: string | Date | null }>(
            "select * from public.fetch_google_calendar_work($1,$2,$3)", [...common, params.p_after],
          )).rows.map((row) => ({
            ...row,
            scheduled_date: row.scheduled_date instanceof Date ? row.scheduled_date.toISOString().slice(0, 10) : row.scheduled_date.slice(0, 10),
            last_synced_date: row.last_synced_date instanceof Date
              ? row.last_synced_date.toISOString().slice(0, 10)
              : row.last_synced_date?.slice(0, 10) ?? null,
          }));
          break;
        case "google_calendar_lease_is_eligible":
          data = (await db.query<{ result: boolean }>(
            "select public.google_calendar_lease_is_eligible($1,$2) as result", common,
          )).rows[0].result;
          break;
        case "advance_google_calendar_work":
          data = (await db.query<{ result: boolean }>("select public.advance_google_calendar_work($1,$2,$3) as result",
            [...common, params.p_job_id])).rows[0].result;
          break;
        case "apply_google_visit_operation":
          data = (await db.query<{ result: boolean }>(
            "select public.apply_google_visit_operation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result",
            [params.p_business_id, params.p_job_id, params.p_lease_token, params.p_expected_updated_at,
              params.p_expected_link_status, params.p_operation, params.p_date, params.p_time,
              params.p_etag, params.p_reason],
          )).rows[0].result;
          break;
        case "finish_google_calendar_work":
          data = (await db.query<{ result: boolean }>("select public.finish_google_calendar_work($1,$2,$3,$4) as result",
            [...common, params.p_error_code, params.p_more])).rows[0].result;
          break;
        default: throw new Error(`Unexpected RPC: ${name}`);
      }
      return Response.json(data);
    };
    const admin = createClient<Database>("https://db.example", "test-key", {
      global: { fetch: rpcFetch }, auth: { persistSession: false, autoRefreshToken: false },
    });
    const googleFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, `/calendar/v3/calendars/calendar%40example.com/events/${link.event_id}`);
      assert.equal(url.search, "");
      const result = await db.query<{ data: unknown }>(`
        select coalesce(json_agg(t), '[]'::json) as data
        from (
          select event_id from public.google_calendar_events
          where business_id = '${business}' and scheduled_job_id = '${job}'
        ) t`);
      return Response.json({
        id: link.event_id, etag: '"v3"', extendedProperties: { private: { proquoteVisit: job } },
        start: { dateTime: "2026-07-02T10:00:00+01:00" },
        end: { dateTime: "2026-07-02T11:00:00+01:00" },
        eventLink: result.rows[0].data,
      });
    };
    const probe = await createGoogleCalendarEvents("access-token", googleFetch, link.event_id)
      .read("calendar@example.com", job);
    assert.equal(probe.kind, "present");
    if (probe.kind === "present") assert.equal(readIcloudEventData(probe.calendarData, job).kind, "valid");
    assert.deepEqual(await runGoogleWorker(admin, {
      clientId: "test-client", clientSecret: "test-secret",
      redirectUri: "https://preview.example/api/google-calendar/callback", encryptionKey: key,
    }, Date.now() + 30_000, googleFetch, async () => "access-token"), { processed: 1, failed: 0 });
  } finally {
    await db.close();
  }
});
