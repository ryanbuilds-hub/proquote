"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { decryptCalendarCredential, encryptCalendarCredential } from "@/lib/calendar-credentials";
import { discoverIcloudCalendars, icloudBasicAuthorization } from "@/lib/icloud-discovery";
import type { Database } from "@/lib/database.types";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWorkspace } from "@/lib/workspace";

type Result = { ok: true; message: string } | { ok: false; error: string };
type DiscoveryResult = { ok: true; calendars: { url: string; name: string }[] } | { ok: false; error: string };

const cookieName = "icloud-setup";
const setupLifetimeSeconds = 600;

function configuredKey(): string | null {
  const key = process.env.ICLOUD_CREDENTIALS_KEY ?? "";
  return process.env.ICLOUD_SYNC_ENABLED === "true" && /^[0-9a-f]{64}$/i.test(key) ? key : null;
}

export async function discoverIcloudCalendar(formData: FormData): Promise<DiscoveryResult> {
  const { business, hasWorkspaceAccess } = await requireWorkspace();
  if (!hasWorkspaceAccess) return { ok: false, error: "An active subscription is required to connect a calendar." };
  const key = configuredKey();
  if (!key) return { ok: false, error: "Calendar sync is not available yet." };
  const username = formData.get("username");
  const password = formData.get("password");
  if (typeof username !== "string" || typeof password !== "string") {
    return { ok: false, error: "Enter your Apple Account email and app-specific password." };
  }
  try {
    const calendars = await discoverIcloudCalendars(icloudBasicAuthorization(username.trim(), password));
    if (!calendars.length) return { ok: false, error: "No iCloud calendars were found for this account." };
    const expiresAt = Date.now() + setupLifetimeSeconds * 1000;
    const encrypted = encryptCalendarCredential(
      JSON.stringify({ username: username.trim(), password, expiresAt }), key, business.id,
    );
    const cookieStore = await cookies();
    cookieStore.set(cookieName, encrypted, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict",
      path: "/", maxAge: setupLifetimeSeconds,
    });
    return { ok: true, calendars };
  } catch {
    return { ok: false, error: "Could not connect to iCloud. Check the Apple Account email and app-specific password, then try again." };
  }
}

export async function connectIcloudCalendar(calendarUrl: string): Promise<Result> {
  const { business, hasWorkspaceAccess } = await requireWorkspace();
  if (!hasWorkspaceAccess) return { ok: false, error: "An active subscription is required to connect a calendar." };
  const key = configuredKey();
  if (!key) return { ok: false, error: "Calendar sync is not available yet." };
  if (typeof calendarUrl !== "string" || calendarUrl.length > 2048) {
    return { ok: false, error: "Choose a calendar from the list." };
  }
  const cookieStore = await cookies();
  const encrypted = cookieStore.get(cookieName)?.value;
  if (!encrypted) return { ok: false, error: "The connection request expired. Start again." };
  let credentials: { username: string; password: string; expiresAt: number };
  try {
    const value: unknown = JSON.parse(decryptCalendarCredential(encrypted, key, business.id));
    if (
      !value || typeof value !== "object" || !("username" in value) || !("password" in value) ||
      !("expiresAt" in value) || typeof value.username !== "string" || typeof value.password !== "string" ||
      typeof value.expiresAt !== "number" || value.expiresAt <= Date.now()
    ) throw new Error("Invalid setup session.");
    credentials = { username: value.username, password: value.password, expiresAt: value.expiresAt };
  } catch {
    cookieStore.delete(cookieName);
    return { ok: false, error: "The connection request expired. Start again." };
  }

  let calendar: { url: string; name: string } | undefined;
  try {
    const calendars = await discoverIcloudCalendars(icloudBasicAuthorization(credentials.username, credentials.password));
    calendar = calendars.find((item) => item.url === calendarUrl);
  } catch {
    return { ok: false, error: "Could not verify the selected calendar. Try again." };
  }
  if (!calendar) return { ok: false, error: "That calendar is no longer available. Start again." };

  const ciphertext = encryptCalendarCredential(JSON.stringify({
    username: credentials.username, password: credentials.password,
  }), key, business.id);
  const { error } = await createAdminClient().from("icloud_calendar_connections").insert({
    business_id: business.id, credential_ciphertext: ciphertext, calendar_url: calendar.url,
    calendar_name: calendar.name, sync_status: "connected",
  });
  if (error) {
    return {
      ok: false,
      error: error.code === "23505"
        ? "A calendar is already connected. Disconnect it before choosing another."
        : "Could not save the calendar connection. Please try again.",
    };
  }
  cookieStore.delete(cookieName);
  revalidatePath("/settings");
  revalidatePath("/schedule");
  return { ok: true, message: "Calendar connected. Sync starts when the background worker runs." };
}

export async function disconnectIcloudCalendar(): Promise<Result> {
  const { business } = await requireWorkspace();
  const { error } = await createAdminClient().from("icloud_calendar_connections")
    .delete().eq("business_id", business.id);
  if (error) return { ok: false, error: "Could not disconnect the calendar. Try again." };
  const cookieStore = await cookies();
  cookieStore.delete(cookieName);
  revalidatePath("/settings");
  revalidatePath("/schedule");
  return { ok: true, message: "Calendar disconnected. Revoke its app-specific password in your Apple Account." };
}

export async function reviewIcloudVisit(jobId: string, operation: "recheck" | "recreate"): Promise<Result> {
  const { business, hasWorkspaceAccess } = await requireWorkspace();
  if (!hasWorkspaceAccess) return { ok: false, error: "An active subscription is required." };
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(jobId)) {
    return { ok: false, error: "Invalid visit." };
  }
  if (operation !== "recheck" && operation !== "recreate") {
    return { ok: false, error: "Choose a valid review action." };
  }
  const admin = createAdminClient();
  const { data: link, error } = await admin.from("icloud_calendar_events")
    .select("sync_status,last_synced_date,last_synced_time,event_etag,last_error_code,updated_at")
    .eq("business_id", business.id).eq("scheduled_job_id", jobId).maybeSingle();
  if (error || !link || !link.sync_status.startsWith("review_")) {
    return { ok: false, error: "That calendar review is no longer available. Refresh and try again." };
  }
  if (
    operation === "recreate" && link.sync_status !== "review_deleted" &&
    !(link.sync_status === "review_unsupported" && link.last_error_code === "unconfirmed-creation")
  ) {
    return { ok: false, error: "This event cannot be recreated from this review." };
  }
  if (operation === "recreate") {
    const { data: job, error: jobError } = await admin.from("scheduled_jobs")
      .select("status").eq("business_id", business.id).eq("id", jobId).maybeSingle();
    if (jobError || !job || job.status !== "scheduled") {
      return { ok: false, error: "Only scheduled visits can be recreated in iCloud." };
    }
  }
  const status: "pending" | "creating" | "synced" = operation === "recreate" ? "pending"
    : link.event_etag ? "synced"
      : link.last_synced_date && link.last_synced_time ? "creating" : "pending";
  const changes: Database["public"]["Tables"]["icloud_calendar_events"]["Update"] = operation === "recreate"
    ? { sync_status: status, event_etag: null, event_url: null, last_synced_date: null, last_synced_time: null, last_error_code: null }
    : { sync_status: status, last_error_code: null };
  const { data: updated, error: updateError } = await admin.from("icloud_calendar_events")
    .update(changes).eq("business_id", business.id).eq("scheduled_job_id", jobId)
    .eq("sync_status", link.sync_status).eq("updated_at", link.updated_at).select("scheduled_job_id").maybeSingle();
  if (updateError || !updated) return { ok: false, error: "This review changed. Refresh and try again." };
  revalidatePath("/schedule");
  return {
    ok: true,
    message: operation === "recreate" ? "The visit is queued to recreate in iCloud." : "The visit will be checked on the next sync.",
  };
}
