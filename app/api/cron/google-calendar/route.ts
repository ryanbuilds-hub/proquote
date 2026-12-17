import { isAuthorizedIcloudCron } from "@/lib/icloud-cron-auth";
import { googleCalendarConfig } from "@/lib/google-calendar-oauth";
import { runGoogleWorker } from "@/lib/google-calendar-worker";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  const config = googleCalendarConfig();
  if (!config) return Response.json({ error: "Google Calendar sync is not configured." }, { status: 503 });
  if (!isAuthorizedIcloudCron(request.headers.get("authorization"), process.env.GOOGLE_CALENDAR_SYNC_SECRET ?? "")) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    const result = await runGoogleWorker(createAdminClient(), config);
    return Response.json(result, { status: result.failed ? 503 : 200 });
  } catch {
    console.error("Google Calendar worker could not complete.");
    return Response.json({ error: "Calendar sync could not complete." }, { status: 503 });
  }
}
