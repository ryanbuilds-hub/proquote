import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { encryptCalendarCredential } from "./calendar-credentials";
import type { Database } from "./database.types";
import { createIcloudEventData } from "./icloud-event-data";
import { runIcloudWorker } from "./icloud-worker";

const business = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const otherBusiness = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const job = "11111111-1111-1111-1111-111111111111";
const lease = "22222222-2222-2222-2222-222222222222";
const otherLease = "33333333-3333-3333-3333-333333333333";

test("calendar database operations enforce tenant access, leases and atomic visit updates", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table public.businesses (id uuid primary key, owner_id uuid, is_suspended boolean not null default false);
      create table public.subscriptions (business_id uuid primary key, status text not null);
      create table public.platform_owner (singleton boolean primary key, user_id uuid not null);
      create table public.clients (id uuid primary key, business_id uuid not null, name text not null);
      create table public.quotes (
        id uuid primary key, business_id uuid not null, client_id uuid,
        quote_number text not null, description text not null
      );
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
    await db.exec(`
      insert into public.businesses(id, owner_id) values
        ('${business}', '99999999-9999-9999-9999-999999999999'),
        ('${otherBusiness}', '88888888-8888-8888-8888-888888888888');
      insert into public.subscriptions values ('${business}', 'active'), ('${otherBusiness}', 'inactive');
      insert into public.icloud_calendar_connections(business_id, credential_ciphertext, calendar_url, sync_status) values
        ('${business}', 'encrypted', 'https://caldav.icloud.com/a/', 'connected'),
        ('${otherBusiness}', 'encrypted', 'https://caldav.icloud.com/b/', 'connected');
      insert into public.quotes(id, business_id, quote_number, description)
        values ('44444444-4444-4444-4444-444444444444', '${business}', 'Q1', 'Repair');
      insert into public.scheduled_jobs(id, business_id, quote_id, scheduled_date, scheduled_time, status)
        values ('${job}', '${business}', '44444444-4444-4444-4444-444444444444', '2026-07-01', '09:30', 'scheduled');
    `);
    const claimed = await db.query<{ business_id: string }>(
      "select business_id from public.claim_icloud_calendar_work($1)", [lease],
    );
    assert.deepEqual(claimed.rows.map((row) => row.business_id), [business]);
    assert.equal((await db.query("select * from public.claim_icloud_calendar_work($1)", [otherLease])).rows.length, 0);
    const fetchWork = async (tenant: string, token: string) => db.query(
      "select * from public.fetch_icloud_calendar_work($1,$2,null)", [tenant, token],
    );
    assert.equal((await fetchWork(business, lease)).rows.length, 1);
    assert.equal((await fetchWork(otherBusiness, lease)).rows.length, 0);
    assert.equal((await fetchWork(business, otherLease)).rows.length, 0);
    await db.query("update public.subscriptions set status = 'canceled' where business_id = $1", [business]);
    assert.equal((await fetchWork(business, lease)).rows.length, 0);
    await db.query("update public.subscriptions set status = 'active' where business_id = $1", [business]);
    const ensure = async (tenant: string, token: string) => (await db.query<{ added: boolean }>(
      "select public.ensure_icloud_visit_link($1,$2,$3) as added", [tenant, job, token],
    )).rows[0].added;
    assert.equal(await ensure(otherBusiness, lease), false);
    assert.equal(await ensure(business, otherLease), false);
    assert.equal(await ensure(business, lease), true);
    assert.equal(await ensure(business, lease), false);

    const revision = (await db.query<{ updated_at: Date }>(
      "select updated_at from public.scheduled_jobs where id = $1", [job],
    )).rows[0].updated_at;
    const apply = async (
      tenant: string, token: string, expectedRevision: Date, linkStatus: string, operation: string,
      date: string | null, time: string | null, etag: string | null, reason: string | null = null,
    ) => (await db.query<{ applied: boolean }>(
      "select public.apply_icloud_visit_operation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as applied",
      [tenant, job, token, expectedRevision, linkStatus, operation, date, time, etag, reason],
    )).rows[0].applied;

    assert.equal(await apply(otherBusiness, lease, revision, "pending", "stage", "2026-07-01", "09:30", null), false);
    assert.equal(await apply(business, otherLease, revision, "pending", "stage", "2026-07-01", "09:30", null), false);
    await db.query("update public.icloud_calendar_connections set lease_until = now() - interval '1 minute' where business_id = $1", [business]);
    assert.equal(await apply(business, lease, revision, "pending", "stage", "2026-07-01", "09:30", null), false);
    await db.query("update public.icloud_calendar_connections set lease_until = now() + interval '2 minutes' where business_id = $1", [business]);
    assert.equal(await apply(business, lease, revision, "pending", "stage", "2026-07-01", "09:30", null), true);
    assert.equal(await apply(business, lease, revision, "creating", "save", "2026-07-01", "09:30", '"v1"'), true);

    await db.exec(`update public.businesses set is_suspended = true where id = '${business}'`);
    assert.equal((await fetchWork(business, lease)).rows.length, 0);
    assert.equal(await apply(business, lease, revision, "synced", "update", "2026-07-02", "10:00", '"v2"'), false);
    await db.exec(`update public.businesses set is_suspended = false where id = '${business}'`);
    assert.equal(await apply(business, lease, revision, "synced", "update", "2026-07-02", "10:00", '"v2"'), true);
    assert.equal(await apply(business, lease, revision, "synced", "update", "2026-07-03", "10:00", '"v3"'), false);
    const updated = await db.query<{ date: string; synced: string; etag: string }>(`
      select j.scheduled_date::text as date, e.last_synced_date::text as synced, e.event_etag as etag
      from public.scheduled_jobs j join public.icloud_calendar_events e on e.scheduled_job_id = j.id
      where j.id = $1`, [job]);
    assert.deepEqual(updated.rows[0], { date: "2026-07-02", synced: "2026-07-02", etag: '"v2"' });
    await db.exec("set role authenticated");
    await assert.rejects(() => db.query("select * from public.claim_icloud_calendar_work($1)", [lease]));
    await db.exec("reset role");

    const key = "a".repeat(64);
    const encrypted = encryptCalendarCredential(
      JSON.stringify({ username: "test@example.com", password: "app-password" }), key, business,
    );
    await db.query(`update public.icloud_calendar_connections
      set credential_ciphertext = $1, lease_token = null, lease_until = null, next_attempt_at = now()
      where business_id = $2`, [encrypted, business]);
    const rpcFetch: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      const params = await request.json() as Record<string, string | boolean | null>;
      const name = new URL(request.url).pathname.split("/").pop();
      const common = [params.p_business_id, params.p_lease_token];
      switch (name) {
        case "claim_icloud_calendar_work": {
          const result = await db.query<{ data: unknown }>(
            "select coalesce(json_agg(t), '[]'::json) as data from public.claim_icloud_calendar_work($1) t",
            [params.p_lease_token],
          );
          return Response.json(result.rows[0].data);
        }
        case "fetch_icloud_calendar_work": {
          const result = await db.query<{ data: unknown }>(
            "select coalesce(json_agg(t), '[]'::json) as data from public.fetch_icloud_calendar_work($1,$2,$3) t",
            [...common, params.p_after],
          );
          return Response.json(result.rows[0].data);
        }
        case "icloud_calendar_lease_is_eligible": {
          const result = await db.query<{ data: boolean }>(
            "select public.icloud_calendar_lease_is_eligible($1,$2) as data", common,
          );
          return Response.json(result.rows[0].data);
        }
        case "advance_icloud_calendar_work": {
          const result = await db.query<{ data: boolean }>(
            "select public.advance_icloud_calendar_work($1,$2,$3) as data", [...common, params.p_job_id],
          );
          return Response.json(result.rows[0].data);
        }
        case "ensure_icloud_visit_link": {
          const result = await db.query<{ data: boolean }>(
            "select public.ensure_icloud_visit_link($1,$2,$3) as data",
            [params.p_business_id, params.p_job_id, params.p_lease_token],
          );
          return Response.json(result.rows[0].data);
        }
        case "apply_icloud_visit_operation": {
          const result = await db.query<{ data: boolean }>(
            "select public.apply_icloud_visit_operation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as data",
            [params.p_business_id, params.p_job_id, params.p_lease_token, params.p_expected_updated_at,
              params.p_expected_link_status, params.p_operation, params.p_date, params.p_time,
              params.p_etag, params.p_reason],
          );
          return Response.json(result.rows[0].data);
        }
        case "finish_icloud_calendar_work": {
          const result = await db.query<{ data: boolean }>(
            "select public.finish_icloud_calendar_work($1,$2,$3,$4) as data",
            [...common, params.p_error_code, params.p_more],
          );
          return Response.json(result.rows[0].data);
        }
        default: throw new Error(`Unexpected RPC: ${name}`);
      }
    };
    const admin = createClient<Database>("https://db.example", "test-key", {
      global: { fetch: rpcFetch }, auth: { persistSession: false, autoRefreshToken: false },
    });
    const remoteData = createIcloudEventData({
      id: job, date: "2026-07-04", time: "10:00", quoteNumber: "Q1", description: "Repair", clientName: "No client linked",
    });
    const calendarFetch: typeof fetch = async (input) => {
      const request = input as Request;
      assert.equal(request.method, "GET");
      assert.equal(request.url, `https://caldav.icloud.com/a/${job}.ics`);
      return new Response(remoteData, { headers: { etag: '"v3"' } });
    };
    assert.deepEqual(await runIcloudWorker(admin, key, Date.now() + 30_000, calendarFetch), { processed: 1, failed: 0 });
    const reconciled = await db.query<{ date: string; synced: string; etag: string }>(`
      select j.scheduled_date::text as date, e.last_synced_date::text as synced, e.event_etag as etag
      from public.scheduled_jobs j join public.icloud_calendar_events e on e.scheduled_job_id = j.id
      where j.id = $1`, [job]);
    assert.deepEqual(reconciled.rows[0], { date: "2026-07-04", synced: "2026-07-04", etag: '"v3"' });

    await db.query("delete from public.icloud_calendar_events where business_id = $1 and scheduled_job_id = $2", [business, job]);
    await db.query("update public.icloud_calendar_connections set next_attempt_at = now() where business_id = $1", [business]);
    let remote: string | null = null;
    let writes = 0;
    const newCalendar: typeof fetch = async (input) => {
      const request = input as Request;
      if (request.method === "GET") {
        return remote === null ? new Response(null, { status: 404 }) : new Response(remote, { headers: { etag: '"created"' } });
      }
      assert.equal(request.method, "PUT");
      assert.equal(request.headers.get("if-none-match"), "*");
      writes += 1;
      remote = await request.text();
      return new Response(null, { status: 201, headers: { etag: '"created"' } });
    };
    assert.deepEqual(await runIcloudWorker(admin, key, Date.now() + 30_000, newCalendar), { processed: 1, failed: 0 });
    assert.equal(writes, 1);
    await db.query("update public.icloud_calendar_connections set next_attempt_at = now() where business_id = $1", [business]);
    remote = null;
    assert.deepEqual(await runIcloudWorker(admin, key, Date.now() + 30_000, newCalendar), { processed: 1, failed: 0 });
    assert.equal(writes, 1);
    const deleted = await db.query<{ sync_status: string; status: string }>(`
      select e.sync_status, j.status from public.scheduled_jobs j
      join public.icloud_calendar_events e on e.scheduled_job_id = j.id where j.id = $1`, [job]);
    assert.deepEqual(deleted.rows[0], { sync_status: "review_deleted", status: "scheduled" });
  } finally {
    await db.close();
  }
});
