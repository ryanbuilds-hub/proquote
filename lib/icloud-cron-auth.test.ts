import test from "node:test";
import assert from "node:assert/strict";
import { isAuthorizedIcloudCron } from "./icloud-cron-auth";

test("accepts only the configured bearer secret", () => {
  const secret = "a".repeat(64);
  assert.equal(isAuthorizedIcloudCron(`Bearer ${secret}`, secret), true);
  assert.equal(isAuthorizedIcloudCron(`Bearer ${"b".repeat(64)}`, secret), false);
  assert.equal(isAuthorizedIcloudCron(null, secret), false);
  assert.equal(isAuthorizedIcloudCron("Bearer short", secret), false);
  assert.equal(isAuthorizedIcloudCron(`Bearer ${secret}`, "short"), false);
});
