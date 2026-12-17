import { isAuthorizedIcloudCron } from "@/lib/icloud-cron-auth";
import { runIcloudWorker } from "@/lib/icloud-worker";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  if (process.env.ICLOUD_SYNC_ENABLED !== "true") {
    return Response.json({ error: "Calendar sync is not enabled." }, { status: 503 });
  }
  const secret = process.env.ICLOUD_SYNC_SECRET ?? "";
  if (!isAuthorizedIcloudCron(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const key = process.env.ICLOUD_CREDENTIALS_KEY ?? "";
  try {
    const result = await runIcloudWorker(createAdminClient(), key);
    return Response.json(result, { status: result.failed ? 503 : 200 });
  } catch {
    console.error("iCloud calendar worker could not complete.");
    return Response.json({ error: "Calendar sync could not complete." }, { status: 503 });
  }
}
