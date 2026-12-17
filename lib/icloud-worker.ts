import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptCalendarCredential } from "./calendar-credentials";
import { normalizeVisitTime } from "./calendar-sync";
import type { Database } from "./database.types";
import { icloudBasicAuthorization } from "./icloud-discovery";
import { createIcloudVisitStore } from "./icloud-database";
import { createIcloudEvents, IcloudHttpError } from "./icloud-events";
import { syncIcloudVisit, type IcloudVisitProvider } from "./icloud-sync-visit";

type Admin = SupabaseClient<Database>;
type Claimed = Database["public"]["Functions"]["claim_icloud_calendar_work"]["Returns"][number];
type Job = Database["public"]["Functions"]["fetch_icloud_calendar_work"]["Returns"][number];
type ErrorCode = "provider_unavailable" | "credentials_invalid" | "configuration_error" | "internal_error";

class CalendarConfigurationError extends Error {}
class CalendarWorkError extends Error {}

function credentials(ciphertext: string, key: string, businessId: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decryptCalendarCredential(ciphertext, key, businessId));
  } catch {
    throw new CalendarConfigurationError("Could not decrypt iCloud credentials.");
  }
  if (
    !parsed || typeof parsed !== "object" || !("username" in parsed) || !("password" in parsed) ||
    typeof parsed.username !== "string" || typeof parsed.password !== "string"
  ) throw new CalendarConfigurationError("Invalid encrypted iCloud credentials.");
  try {
    return icloudBasicAuthorization(parsed.username, parsed.password);
  } catch {
    throw new CalendarConfigurationError("Invalid encrypted iCloud credentials.");
  }
}

async function eligible(admin: Admin, claimed: Claimed, token: string): Promise<boolean> {
  const { data, error } = await admin.rpc("icloud_calendar_lease_is_eligible", {
    p_business_id: claimed.business_id, p_lease_token: token,
  });
  if (error) throw new CalendarWorkError("Could not check the calendar lease.");
  return data;
}

async function processJob(
  admin: Admin, claimed: Claimed, token: string, job: Job, provider: IcloudVisitProvider,
): Promise<void> {
  if (!await eligible(admin, claimed, token)) throw new CalendarWorkError("Calendar lease or workspace access expired.");
  let linkStatus = job.link_status;
  if (!linkStatus) {
    const { data, error } = await admin.rpc("ensure_icloud_visit_link", {
      p_business_id: claimed.business_id, p_job_id: job.id, p_lease_token: token,
    });
    if (error) throw new CalendarWorkError("Could not initialize a calendar link.");
    if (!data) return;
    linkStatus = "pending";
  }
  if (!["pending", "creating", "synced"].includes(linkStatus)) return;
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
    visit, link, claimed.calendar_url,
    createIcloudVisitStore(admin, claimed.business_id, token, job, linkStatus), guardedProvider,
  );
}

async function processClaim(
  admin: Admin, claimed: Claimed, token: string, key: string, deadline: number, transport: typeof fetch,
): Promise<boolean> {
  const authorization = credentials(claimed.credential_ciphertext, key, claimed.business_id);
  const provider = createIcloudEvents(authorization, transport);
  const { data: jobs, error } = await admin.rpc("fetch_icloud_calendar_work", {
    p_business_id: claimed.business_id, p_lease_token: token, p_after: claimed.scan_after_job_id,
  });
  if (error) throw new CalendarWorkError("Could not load calendar work.");
  if (!await eligible(admin, claimed, token)) throw new CalendarWorkError("Calendar lease or workspace access expired.");
  let processed = 0;
  for (const job of jobs.slice(0, 20)) {
    if (Date.now() >= deadline) break;
    await processJob(admin, claimed, token, job, provider);
    const { data: advanced, error: advanceError } = await admin.rpc("advance_icloud_calendar_work", {
      p_business_id: claimed.business_id, p_lease_token: token, p_job_id: job.id,
    });
    if (advanceError || !advanced) throw new CalendarWorkError("Could not advance calendar work.");
    processed += 1;
  }
  return jobs.length > processed;
}

export async function runIcloudWorker(
  admin: Admin, key: string, deadline = Date.now() + 40_000, transport: typeof fetch = fetch,
): Promise<{ processed: number; failed: number }> {
  if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error("The iCloud encryption key is not configured.");
  let processed = 0;
  let failed = 0;
  while (processed + failed < 10 && Date.now() < deadline) {
    const token = randomUUID();
    const { data, error } = await admin.rpc("claim_icloud_calendar_work", { p_lease_token: token });
    if (error) throw new Error("Could not claim calendar work.");
    const claimed = data[0];
    if (!claimed) break;
    let errorCode: ErrorCode | null = null;
    let more = false;
    try {
      more = await processClaim(admin, claimed, token, key, deadline, transport);
      processed += 1;
    } catch (error) {
      failed += 1;
      errorCode = error instanceof CalendarConfigurationError
        ? "configuration_error"
        : error instanceof CalendarWorkError
          ? "internal_error"
          : error instanceof IcloudHttpError && (error.status === 401 || error.status === 403)
            ? "credentials_invalid"
            : error instanceof IcloudHttpError || error instanceof TypeError ||
              (error instanceof Error && error.name === "TimeoutError")
              ? "provider_unavailable" : "internal_error";
      console.error("iCloud calendar work failed:", errorCode);
    }
    const { data: finished, error: finishError } = await admin.rpc("finish_icloud_calendar_work", {
      p_business_id: claimed.business_id, p_lease_token: token, p_error_code: errorCode, p_more: more,
    });
    if (finishError || !finished) throw new Error("Could not finish calendar work.");
  }
  return { processed, failed };
}
