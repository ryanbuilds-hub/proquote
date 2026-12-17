import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeVisitTime } from "./calendar-sync";
import type { Database } from "./database.types";
import { createCalendarVisitStore } from "./icloud-database";
import { createGoogleCalendarEvents, GoogleCalendarHttpError } from "./google-calendar-events";
import {
  googleCalendarAccessToken, GoogleCalendarCredentialError, type GoogleOAuthConfig,
} from "./google-calendar-oauth";
import { syncIcloudVisit, type IcloudVisitProvider } from "./icloud-sync-visit";

type Admin = SupabaseClient<Database>;
type Claimed = Database["public"]["Functions"]["claim_google_calendar_work"]["Returns"][number];
type Job = Database["public"]["Functions"]["fetch_google_calendar_work"]["Returns"][number];
type ErrorCode = "provider_unavailable" | "credentials_invalid" | "configuration_error" | "internal_error";

class CalendarWorkError extends Error {}

async function eligible(admin: Admin, claimed: Claimed, token: string): Promise<boolean> {
  const { data, error } = await admin.rpc("google_calendar_lease_is_eligible", {
    p_business_id: claimed.business_id, p_lease_token: token,
  });
  if (error) throw new CalendarWorkError("Could not check the calendar lease.");
  return data;
}

async function processJob(
  admin: Admin, claimed: Claimed, token: string, job: Job, accessToken: string, transport: typeof fetch,
): Promise<void> {
  if (!await eligible(admin, claimed, token)) throw new CalendarWorkError("Calendar lease or workspace access expired.");
  let linkStatus = job.link_status;
  if (!linkStatus) {
    const { data, error } = await admin.rpc("ensure_google_visit_link", {
      p_business_id: claimed.business_id, p_job_id: job.id, p_lease_token: token,
    });
    if (error) throw new CalendarWorkError("Could not initialize a calendar link.");
    if (!data) return;
    linkStatus = "pending";
  }
  if (!["pending", "creating", "synced"].includes(linkStatus)) return;
  const { data: savedLink, error: linkError } = await admin.from("google_calendar_events")
    .select("event_id").eq("business_id", claimed.business_id).eq("scheduled_job_id", job.id).maybeSingle();
  if (linkError || !savedLink) throw new CalendarWorkError("Could not load the calendar event link.");
  const provider = createGoogleCalendarEvents(accessToken, transport, savedLink.event_id);
  const lastTime = job.last_synced_time ? normalizeVisitTime(job.last_synced_time) : null;
  const lastSynced = job.last_synced_date && lastTime
    ? { date: job.last_synced_date, time: lastTime }
    : null;
  if (linkStatus !== "pending" && !lastSynced) throw new CalendarWorkError("Calendar link state is invalid.");
  const link = linkStatus === "pending"
    ? { kind: "new" as const }
    : linkStatus === "creating" && lastSynced
      ? { kind: "creating" as const, intendedTime: lastSynced }
      : lastSynced ? { kind: "synced" as const, lastSyncedTime: lastSynced }
        : null;
  if (!link) throw new CalendarWorkError("Calendar link state is invalid.");
  const visit = {
    id: job.id,
    date: job.scheduled_date,
    time: job.scheduled_time,
    status: job.status,
    quoteNumber: job.quote_number,
    description: job.description,
    clientName: job.client_name,
  };
  const guardedProvider: IcloudVisitProvider = {
    read: async (...args) => {
      if (!await eligible(admin, claimed, token)) throw new CalendarWorkError("Calendar lease or workspace access expired.");
      return provider.read(...args);
    },
    write: async (...args) => {
      if (!await eligible(admin, claimed, token)) throw new CalendarWorkError("Calendar lease or workspace access expired.");
      return provider.write(...args);
    },
  };
  await syncIcloudVisit(
    visit, link, claimed.calendar_id,
    createCalendarVisitStore(admin, claimed.business_id, token, job, linkStatus, "google"), guardedProvider,
  );
}

async function processClaim(
  admin: Admin, claimed: Claimed, token: string, config: GoogleOAuthConfig, deadline: number, transport: typeof fetch,
  accessToken: typeof googleCalendarAccessToken,
): Promise<boolean> {
  const authorization = await accessToken(config, claimed.business_id, claimed.credential_ciphertext);
  const { data: jobs, error } = await admin.rpc("fetch_google_calendar_work", {
    p_business_id: claimed.business_id, p_lease_token: token, p_after: claimed.scan_after_job_id,
  });
  if (error) throw new CalendarWorkError("Could not load calendar work.");
  if (!await eligible(admin, claimed, token)) throw new CalendarWorkError("Calendar lease or workspace access expired.");
  let processed = 0;
  for (const job of jobs.slice(0, 20)) {
    if (Date.now() >= deadline) break;
    await processJob(admin, claimed, token, job, authorization, transport);
    const { data: advanced, error: advanceError } = await admin.rpc("advance_google_calendar_work", {
      p_business_id: claimed.business_id, p_lease_token: token, p_job_id: job.id,
    });
    if (advanceError || !advanced) throw new CalendarWorkError("Could not advance calendar work.");
    processed += 1;
  }
  return jobs.length > processed;
}

export async function runGoogleWorker(
  admin: Admin, config: GoogleOAuthConfig, deadline = Date.now() + 40_000, transport: typeof fetch = fetch,
  accessToken: typeof googleCalendarAccessToken = googleCalendarAccessToken,
): Promise<{ processed: number; failed: number }> {
  if (!/^[0-9a-f]{64}$/i.test(config.encryptionKey)) throw new Error("The Google encryption key is not configured.");
  let processed = 0;
  let failed = 0;
  while (processed + failed < 10 && Date.now() < deadline) {
    const token = randomUUID();
    const { data, error } = await admin.rpc("claim_google_calendar_work", { p_lease_token: token });
    if (error) throw new Error("Could not claim calendar work.");
    const claimed = data[0];
    if (!claimed) break;
    let errorCode: ErrorCode | null = null;
    let more = false;
    try {
      more = await processClaim(admin, claimed, token, config, deadline, transport, accessToken);
      processed += 1;
    } catch (error) {
      failed += 1;
      errorCode = error instanceof GoogleCalendarCredentialError
          ? "credentials_invalid"
          : error instanceof CalendarWorkError
          ? "internal_error"
          : error instanceof GoogleCalendarHttpError && error.status === 401
            ? "credentials_invalid"
            : error instanceof GoogleCalendarHttpError || error instanceof TypeError ||
              (error instanceof Error && error.name === "TimeoutError")
              ? "provider_unavailable" : "internal_error";
      console.error("Google calendar work failed:", errorCode);
    }
    const { data: finished, error: finishError } = await admin.rpc("finish_google_calendar_work", {
      p_business_id: claimed.business_id, p_lease_token: token, p_error_code: errorCode, p_more: more,
    });
    if (finishError || !finished) throw new Error("Could not finish calendar work.");
  }
  return { processed, failed };
}
