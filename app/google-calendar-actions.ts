"use server";

import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { listGoogleCalendars } from "@/lib/google-calendar-events";
import { beginGoogleCalendarAuthorization, googleCalendarAccessToken, googleCalendarConfig } from "@/lib/google-calendar-oauth";
import { googleSetupCookie, googleSetupSeconds, googleStateCookie, openGoogleSetup } from "@/lib/google-calendar-setup";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWorkspace } from "@/lib/workspace";

type Result = { ok: true; message: string } | { ok: false; error: string };
type CalendarsResult = { ok: true; calendars: { id: string; name: string }[] } | { ok: false; error: string };

export async function startGoogleCalendar(): Promise<Result> {
  const { business, hasWorkspaceAccess } = await requireWorkspace();
  if (!hasWorkspaceAccess) return { ok: false, error: "An active subscription is required to connect a calendar." };
  const config = googleCalendarConfig();
  if (!config) return { ok: false, error: "Google Calendar sync is not available yet." };
  const { data: existing, error } = await createAdminClient().from("google_calendar_connections")
    .select("business_id").eq("business_id", business.id).maybeSingle();
  if (error) return { ok: false, error: "Could not check the calendar connection. Please try again." };
  if (existing) return { ok: false, error: "Disconnect the existing Google calendar first." };
  const { url, session } = beginGoogleCalendarAuthorization(config, business.id);
  const cookieStore = await cookies();
  cookieStore.delete(googleSetupCookie);
  cookieStore.set(googleStateCookie, session, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
    path: "/", maxAge: googleSetupSeconds,
  });
  redirect(url);
}

async function setupCredential(businessId: string): Promise<{ credential: string } | null> {
  const config = googleCalendarConfig();
  const value = (await cookies()).get(googleSetupCookie)?.value;
  if (!config || !value) return null;
  try {
    return { credential: openGoogleSetup(value, config.encryptionKey, businessId) };
  } catch {
    return null;
  }
}

export async function findGoogleCalendars(): Promise<CalendarsResult> {
  const { business, hasWorkspaceAccess } = await requireWorkspace();
  const config = googleCalendarConfig();
  if (!hasWorkspaceAccess) return { ok: false, error: "An active subscription is required." };
  if (!config) return { ok: false, error: "Google Calendar sync is not available yet." };
  const setup = await setupCredential(business.id);
  if (!setup) return { ok: false, error: "The connection request expired. Start again." };
  try {
    const token = await googleCalendarAccessToken(config, business.id, setup.credential);
    const calendars = await listGoogleCalendars(token);
    if (!calendars.length) return { ok: false, error: "No owned calendars were found in this Google account." };
    return { ok: true, calendars };
  } catch {
    console.error("Could not list Google calendars.");
    return { ok: false, error: "Could not list your Google calendars. Start the connection again." };
  }
}

export async function connectGoogleCalendar(calendarId: string): Promise<Result> {
  const { business, hasWorkspaceAccess } = await requireWorkspace();
  const config = googleCalendarConfig();
  if (!hasWorkspaceAccess) return { ok: false, error: "An active subscription is required." };
  if (!config) return { ok: false, error: "Google Calendar sync is not available yet." };
  if (typeof calendarId !== "string" || calendarId.length > 1024) return { ok: false, error: "Choose a calendar from the list." };
  const setup = await setupCredential(business.id);
  if (!setup) return { ok: false, error: "The connection request expired. Start again." };
  let selected: { id: string; name: string } | undefined;
  try {
    const token = await googleCalendarAccessToken(config, business.id, setup.credential);
    selected = (await listGoogleCalendars(token)).find((item) => item.id === calendarId);
  } catch {
    console.error("Could not verify the selected Google calendar.");
    return { ok: false, error: "Could not verify the selected calendar. Try again." };
  }
  if (!selected) return { ok: false, error: "That calendar is no longer available. Start again." };
  const { error } = await createAdminClient().from("google_calendar_connections").insert({
    business_id: business.id, credential_ciphertext: setup.credential, calendar_id: selected.id,
    calendar_name: selected.name, sync_status: "connected",
  });
  if (error) return {
    ok: false,
    error: error.code === "23505" ? "A Google calendar is already connected." : "Could not save the calendar connection. Try again.",
  };
  (await cookies()).delete(googleSetupCookie);
  revalidatePath("/settings");
  revalidatePath("/schedule");
  return { ok: true, message: "Google Calendar connected. Sync starts when the background worker runs." };
}

export async function disconnectGoogleCalendar(): Promise<Result> {
  const { business } = await requireWorkspace();
  const { error } = await createAdminClient().from("google_calendar_connections").delete().eq("business_id", business.id);
  if (error) return { ok: false, error: "Could not disconnect the calendar. Try again." };
  const cookieStore = await cookies();
  cookieStore.delete(googleSetupCookie);
  cookieStore.delete(googleStateCookie);
  revalidatePath("/settings");
  revalidatePath("/schedule");
  return { ok: true, message: "Calendar disconnected. You can also remove ProQuote access in your Google Account." };
}

export async function reviewGoogleVisit(jobId: string, operation: "recheck" | "recreate"): Promise<Result> {
  const { business, hasWorkspaceAccess } = await requireWorkspace();
  if (!hasWorkspaceAccess) return { ok: false, error: "An active subscription is required." };
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(jobId)) {
    return { ok: false, error: "Invalid visit." };
  }
  if (operation !== "recheck" && operation !== "recreate") {
    return { ok: false, error: "Choose a valid review action." };
  }
  const admin = createAdminClient();
  const { data: link, error } = await admin.from("google_calendar_events")
    .select("sync_status,last_synced_date,last_synced_time,event_etag,last_error_code,updated_at")
    .eq("business_id", business.id).eq("scheduled_job_id", jobId).maybeSingle();
  if (error || !link || !link.sync_status.startsWith("review_")) {
    return { ok: false, error: "That calendar review is no longer available. Refresh and try again." };
  }
  if (operation === "recreate" && link.sync_status !== "review_deleted" &&
      !(link.sync_status === "review_unsupported" && link.last_error_code === "unconfirmed-creation")) {
    return { ok: false, error: "This event cannot be recreated from this review." };
  }
  if (operation === "recreate") {
    const { data: job, error: jobError } = await admin.from("scheduled_jobs")
      .select("status").eq("business_id", business.id).eq("id", jobId).maybeSingle();
    if (jobError || !job || job.status !== "scheduled") {
      return { ok: false, error: "Only scheduled visits can be recreated in Google Calendar." };
    }
  }
  const status: "pending" | "creating" | "synced" = operation === "recreate" ? "pending"
    : link.event_etag ? "synced"
      : link.last_synced_date && link.last_synced_time ? "creating" : "pending";
  const changes = operation === "recreate"
    ? { sync_status: status, event_etag: null, event_id: randomUUID().replaceAll("-", ""), last_synced_date: null, last_synced_time: null, last_error_code: null }
    : { sync_status: status, last_error_code: null };
  const { data: updated, error: updateError } = await admin.from("google_calendar_events")
    .update(changes).eq("business_id", business.id).eq("scheduled_job_id", jobId)
    .eq("sync_status", link.sync_status).eq("updated_at", link.updated_at).select("scheduled_job_id").maybeSingle();
  if (updateError || !updated) return { ok: false, error: "This review changed. Refresh and try again." };
  revalidatePath("/schedule");
  return {
    ok: true,
    message: operation === "recreate" ? "The visit is queued to recreate in Google Calendar." : "The visit will be checked on the next sync.",
  };
}
