import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { completeGoogleCalendarAuthorization, googleCalendarConfig } from "@/lib/google-calendar-oauth";
import { googleSetupCookie, googleSetupSeconds, googleStateCookie, sealGoogleSetup } from "@/lib/google-calendar-setup";
import { requireWorkspace } from "@/lib/workspace";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const config = googleCalendarConfig();
  if (!config) return Response.json({ error: "Google Calendar is not configured." }, {
    status: 503, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
  const cookieStore = await cookies();
  const session = cookieStore.get(googleStateCookie)?.value;
  cookieStore.delete(googleStateCookie);
  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  const code = params.get("code") ?? "";
  let success = false;
  if (session && state && code && params.getAll("state").length === 1 &&
      params.getAll("code").length === 1 && !params.has("error")) {
    const { business, hasWorkspaceAccess } = await requireWorkspace();
    if (hasWorkspaceAccess) {
      try {
        const credential = await completeGoogleCalendarAuthorization(config, business.id, session, state, code);
        cookieStore.set(googleSetupCookie, sealGoogleSetup(credential, config.encryptionKey, business.id), {
          httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
          path: "/", maxAge: googleSetupSeconds,
        });
        success = true;
      } catch {
        console.error("Google Calendar authorization could not be completed.");
      }
    }
  }
  const destination = new URL("/settings", config.redirectUri);
  destination.searchParams.set("google_calendar", success ? "select" : "error");
  const response = NextResponse.redirect(destination, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
