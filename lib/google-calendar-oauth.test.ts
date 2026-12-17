import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { decryptCalendarCredential, encryptCalendarCredential } from "./calendar-credentials";
import {
  beginGoogleCalendarAuthorization, completeGoogleCalendarAuthorization, googleCalendarListScope, googleCalendarScope,
} from "./google-calendar-oauth";

const business = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const config = {
  clientId: "test-client", clientSecret: "test-secret",
  redirectUri: "https://preview.example/api/google-calendar/callback",
  encryptionKey: "a".repeat(64),
};

test("Google authorization uses a tenant-bound state and PKCE challenge", () => {
  const { url, session } = beginGoogleCalendarAuthorization(config, business);
  const saved = JSON.parse(decryptCalendarCredential(session, config.encryptionKey, business, "google"));
  const params = new URL(url).searchParams;
  assert.equal(params.get("state"), saved.state);
  assert.equal(params.get("access_type"), "offline");
  assert.deepEqual(params.get("scope")?.split(" "), [googleCalendarScope, googleCalendarListScope]);
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.equal(params.get("code_challenge"), createHash("sha256").update(saved.verifier).digest("base64url"));
  assert.throws(() => decryptCalendarCredential(session, config.encryptionKey, business));
  assert.throws(() => decryptCalendarCredential(session, config.encryptionKey, "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "google"));
});

test("rejects expired, mismatched and cross-business state before contacting Google", async () => {
  const { session } = beginGoogleCalendarAuthorization(config, business);
  const saved = JSON.parse(decryptCalendarCredential(session, config.encryptionKey, business, "google"));
  await assert.rejects(() => completeGoogleCalendarAuthorization(config, business, session, "x".repeat(43), "code"));
  await assert.rejects(() => completeGoogleCalendarAuthorization(
    config, "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", session, saved.state, "code",
  ));
  const expired = encryptCalendarCredential(JSON.stringify({ ...saved, expiresAt: Date.now() - 1 }), config.encryptionKey, business, "google");
  await assert.rejects(() => completeGoogleCalendarAuthorization(config, business, expired, saved.state, "code"));
});

test("rejects insecure or unexpected OAuth callback URLs", () => {
  for (const redirectUri of ["http://example.com/api/google-calendar/callback", "https://preview.example/other"]) {
    assert.throws(() => beginGoogleCalendarAuthorization({ ...config, redirectUri }, business));
  }
});
