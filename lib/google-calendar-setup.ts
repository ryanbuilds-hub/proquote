import { decryptCalendarCredential, encryptCalendarCredential } from "./calendar-credentials";

export const googleStateCookie = "google-calendar-state";
export const googleSetupCookie = "google-calendar-setup";
export const googleSetupSeconds = 600;

export function sealGoogleSetup(credential: string, key: string, businessId: string): string {
  return encryptCalendarCredential(
    JSON.stringify({ credential, expiresAt: Date.now() + googleSetupSeconds * 1000 }), key, businessId, "google",
  );
}

export function openGoogleSetup(value: string, key: string, businessId: string): string {
  const parsed: unknown = JSON.parse(decryptCalendarCredential(value, key, businessId, "google"));
  if (!parsed || typeof parsed !== "object" || !("credential" in parsed) ||
      typeof parsed.credential !== "string" || !parsed.credential || !("expiresAt" in parsed) ||
      typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Date.now()) {
    throw new Error("The Google Calendar connection request expired.");
  }
  return parsed.credential;
}
