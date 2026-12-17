import test from "node:test";
import assert from "node:assert/strict";
import { decideCalendarSync, resolveDublinVisitTime } from "./calendar-sync";

const original = { date: "2026-12-16", time: "09:00" };
const later = { date: "2026-12-16", time: "10:00" };
const other = { date: "2026-12-17", time: "11:00" };

test("syncs a new or rescheduled visit in the appropriate direction", () => {
  assert.equal(decideCalendarSync({ ...original, status: "scheduled" }, { kind: "unlinked" }), "create-calendar-event");
  assert.equal(decideCalendarSync({ ...later, status: "scheduled" }, { kind: "present", time: original, lastSyncedTime: original }), "update-calendar-event");
  assert.equal(decideCalendarSync({ ...original, status: "scheduled" }, { kind: "present", time: later, lastSyncedTime: original }), "update-scheduled-visit");
  assert.equal(decideCalendarSync({ ...later, status: "scheduled" }, { kind: "present", time: later, lastSyncedTime: original }), "unchanged");
});

test("flags deletions, concurrent edits and locked visits instead of overwriting them", () => {
  assert.equal(decideCalendarSync({ ...original, status: "scheduled" }, { kind: "missing" }), "review-deleted-event");
  assert.equal(decideCalendarSync({ ...later, status: "scheduled" }, { kind: "present", time: other, lastSyncedTime: original }), "review-conflict");
  assert.equal(decideCalendarSync({ ...original, status: "completed" }, { kind: "present", time: later, lastSyncedTime: original }), "review-locked-visit");
  assert.equal(decideCalendarSync({ ...original, status: "in_progress" }, { kind: "present", time: later, lastSyncedTime: original }), "review-locked-visit");
});

test("rejects malformed dates and times", () => {
  assert.throws(() => decideCalendarSync({ date: "2026-02-30", time: "09:00", status: "scheduled" }, { kind: "unlinked" }));
  assert.throws(() => decideCalendarSync({ ...original, status: "scheduled" }, { kind: "present", time: { ...later, time: "24:00" }, lastSyncedTime: original }));
});

test("resolves Irish local time and flags daylight-saving gaps and overlaps", () => {
  assert.deepEqual(resolveDublinVisitTime({ date: "2027-01-15", time: "09:00" }), {
    kind: "valid", utc: "2027-01-15T09:00:00.000Z",
  });
  assert.deepEqual(resolveDublinVisitTime({ date: "2027-06-15", time: "09:00" }), {
    kind: "valid", utc: "2027-06-15T08:00:00.000Z",
  });
  assert.deepEqual(resolveDublinVisitTime({ date: "2027-03-28", time: "01:30" }), { kind: "nonexistent" });
  assert.deepEqual(resolveDublinVisitTime({ date: "2027-10-31", time: "01:30" }), { kind: "ambiguous" });
});
