import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { decryptCalendarCredential, encryptCalendarCredential } from "./calendar-credentials";

export const googleCalendarScope = "https://www.googleapis.com/auth/calendar.events.owned";
export const googleCalendarListScope = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
const lifetimeMs = 10 * 60 * 1000;

export class GoogleCalendarCredentialError extends Error {}

export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  encryptionKey: string;
};

export function googleCalendarConfig(): GoogleOAuthConfig | null {
  const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID ?? "";
  const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET ?? "";
  const encryptionKey = process.env.GOOGLE_CALENDAR_CREDENTIALS_KEY ?? "";
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  if (process.env.GOOGLE_CALENDAR_SYNC_ENABLED !== "true" || !clientId || !clientSecret ||
      !/^[0-9a-f]{64}$/i.test(encryptionKey) || !appUrl) return null;
  try {
    const origin = new URL(appUrl);
    if (origin.username || origin.password || origin.search || origin.hash ||
        origin.pathname !== "/" || (origin.protocol !== "https:" &&
        !(origin.protocol === "http:" && origin.hostname === "localhost"))) return null;
    return { clientId, clientSecret, encryptionKey, redirectUri: `${origin.origin}/api/google-calendar/callback` };
  } catch {
    return null;
  }
}

function client(config: GoogleOAuthConfig): OAuth2Client {
  const uri = new URL(config.redirectUri);
  if (
    !config.clientId || !config.clientSecret ||
    (uri.protocol !== "https:" && !(uri.protocol === "http:" && uri.hostname === "localhost")) ||
    uri.username || uri.password || uri.search || uri.hash ||
    uri.pathname !== "/api/google-calendar/callback"
  ) throw new Error("Google Calendar authorization is not configured correctly.");
  return new OAuth2Client(config.clientId, config.clientSecret, uri.toString());
}

export function beginGoogleCalendarAuthorization(config: GoogleOAuthConfig, businessId: string) {
  const oauth = client(config);
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const session = encryptCalendarCredential(
    JSON.stringify({ state, verifier, expiresAt: Date.now() + lifetimeMs }),
    config.encryptionKey, businessId, "google",
  );
  const url = oauth.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: [googleCalendarScope, googleCalendarListScope],
    state,
    code_challenge_method: CodeChallengeMethod.S256,
    code_challenge: challenge,
  });
  return { url, session };
}

export async function completeGoogleCalendarAuthorization(
  config: GoogleOAuthConfig,
  businessId: string,
  session: string,
  state: string,
  code: string,
): Promise<string> {
  const oauth = client(config);
  let value: unknown;
  try {
    value = JSON.parse(decryptCalendarCredential(session, config.encryptionKey, businessId, "google"));
  } catch {
    throw new Error("The Google Calendar connection request expired.");
  }
  if (
    !value || typeof value !== "object" || !("state" in value) || !("verifier" in value) ||
    !("expiresAt" in value) || typeof value.state !== "string" ||
    typeof value.verifier !== "string" || typeof value.expiresAt !== "number" ||
    value.expiresAt <= Date.now() || !/^[A-Za-z0-9_-]{43}$/.test(value.state) ||
    !/^[A-Za-z0-9_-]{43}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(value.verifier) ||
    !timingSafeEqual(Buffer.from(value.state), Buffer.from(state)) ||
    !code || code.length > 4096
  ) throw new Error("The Google Calendar connection request is invalid or expired.");
  const { tokens } = await oauth.getToken({
    code, codeVerifier: value.verifier, redirect_uri: config.redirectUri,
  });
  const scopes = tokens.scope?.split(" ") ?? [];
  if (!tokens.refresh_token || !scopes.includes(googleCalendarScope) || !scopes.includes(googleCalendarListScope)) {
    throw new Error("Google did not grant offline access to the calendar.");
  }
  return encryptCalendarCredential(
    JSON.stringify({ refreshToken: tokens.refresh_token }), config.encryptionKey, businessId, "google",
  );
}

export async function googleCalendarAccessToken(
  config: GoogleOAuthConfig, businessId: string, credential: string,
): Promise<string> {
  const oauth = client(config);
  let value: unknown;
  try {
    value = JSON.parse(decryptCalendarCredential(credential, config.encryptionKey, businessId, "google"));
  } catch {
    throw new Error("Could not decrypt Google Calendar credentials.");
  }
  if (!value || typeof value !== "object" || !("refreshToken" in value) ||
      typeof value.refreshToken !== "string" || !value.refreshToken) {
    throw new Error("Invalid Google Calendar credentials.");
  }
  oauth.setCredentials({ refresh_token: value.refreshToken });
  let response;
  try {
    response = await oauth.getAccessToken();
  } catch (error) {
    const candidate = error && typeof error === "object" ? error : null;
    const responseData = candidate && "response" in candidate &&
      candidate.response && typeof candidate.response === "object" &&
      "data" in candidate.response && candidate.response.data && typeof candidate.response.data === "object"
      ? candidate.response.data : null;
    if (responseData && "error" in responseData && responseData.error === "invalid_grant") {
      throw new GoogleCalendarCredentialError("Google Calendar authorization has expired.");
    }
    throw error;
  }
  if (!response.token) throw new Error("Could not refresh Google Calendar credentials.");
  return response.token;
}
