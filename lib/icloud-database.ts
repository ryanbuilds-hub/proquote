import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { IcloudVisitStore } from "./icloud-sync-visit";

type LinkStatus = Database["public"]["Tables"]["icloud_calendar_events"]["Row"]["sync_status"];

export function createIcloudVisitStore(
  admin: SupabaseClient<Database>,
  businessId: string,
  leaseToken: string,
  job: { id: string; updated_at: string },
  initialLinkStatus: LinkStatus,
): IcloudVisitStore {
  return createCalendarVisitStore(admin, businessId, leaseToken, job, initialLinkStatus, "icloud");
}

export function createCalendarVisitStore(
  admin: SupabaseClient<Database>,
  businessId: string,
  leaseToken: string,
  job: { id: string; updated_at: string },
  initialLinkStatus: LinkStatus,
  provider: "icloud" | "google",
): IcloudVisitStore {
  let linkStatus = initialLinkStatus;

  async function apply(
    operation: "stage" | "save" | "update" | "review",
    values: { date?: string; time?: string; etag?: string; reason?: string } = {},
  ): Promise<boolean> {
    const { data, error } = await admin.rpc(
      provider === "icloud" ? "apply_icloud_visit_operation" : "apply_google_visit_operation", {
      p_business_id: businessId,
      p_job_id: job.id,
      p_lease_token: leaseToken,
      p_expected_updated_at: job.updated_at,
      p_expected_link_status: linkStatus,
      p_operation: operation,
      p_date: values.date ?? null,
      p_time: values.time ?? null,
      p_etag: values.etag ?? null,
      p_reason: values.reason ?? null,
    });
    if (error) throw new Error("Could not save a calendar sync operation.");
    if (data && operation === "stage") linkStatus = "creating";
    if (data && operation === "save") linkStatus = "synced";
    return data;
  }

  return {
    stageCreate: async (_visit, time) => apply("stage", time),
    saveSynced: async (_visit, time, etag) => apply("save", { ...time, etag }),
    updateVisit: async (_visit, time, etag) => apply("update", { ...time, etag }),
    flagReview: async (_visit, reason) => apply("review", { reason }),
  };
}
