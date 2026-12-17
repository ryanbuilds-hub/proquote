import test from "node:test";
import assert from "node:assert/strict";
import { decryptCalendarCredential, encryptCalendarCredential } from "./calendar-credentials";

const key = "a".repeat(64);
const business = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

test("encrypts calendar credentials with a fresh nonce", () => {
  const first = encryptCalendarCredential("test-password", key, business);
  const second = encryptCalendarCredential("test-password", key, business);
  assert.notEqual(first, second);
  assert.ok(!first.includes("test-password"));
  assert.equal(decryptCalendarCredential(first, key, business), "test-password");
});

test("rejects altered data and credentials bound to another business or key", () => {
  const value = encryptCalendarCredential("test-password", key, business);
  const parts = value.split(".");
  parts[3] = `${parts[3][0] === "0" ? "1" : "0"}${parts[3].slice(1)}`;
  assert.throws(() => decryptCalendarCredential(parts.join("."), key, business));
  assert.throws(() => decryptCalendarCredential(value, key, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"));
  assert.throws(() => decryptCalendarCredential(value, "b".repeat(64), business));
});

test("rejects malformed configuration and ciphertext", () => {
  assert.throws(() => encryptCalendarCredential("password", "short", business));
  assert.throws(() => encryptCalendarCredential("", key, business));
  assert.throws(() => encryptCalendarCredential("password", key, "invalid"));
  assert.throws(() => decryptCalendarCredential("v1.invalid", key, business));
});
