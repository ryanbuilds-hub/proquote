import test from "node:test";
import assert from "node:assert/strict";
import { createIcloudEventData } from "./icloud-event-data";
import { syncIcloudVisit, type IcloudVisitProvider, type IcloudVisitStore } from "./icloud-sync-visit";

const visit = {
  id: "12345678-1234-1234-1234-123456789abc", date: "2026-07-01", time: "09:30",
  quoteNumber: "Q1", description: "Repair", clientName: "Client", status: "scheduled" as const,
};
const calendarUrl = "https://caldav.icloud.com/user/calendar/";
const time = { date: visit.date, time: visit.time };
const event = (date: string, timeValue: string, etag = '"v1"') => ({
  kind: "present" as const, etag, calendarData: createIcloudEventData({ ...visit, date, time: timeValue }),
});

function fixture(initial: Awaited<ReturnType<IcloudVisitProvider["read"]>>) {
  let remote = initial;
  const calls: string[] = [];
  const store: IcloudVisitStore = {
    stageCreate: async () => { calls.push("stage"); return true; },
    saveSynced: async () => { calls.push("save"); return true; },
    updateVisit: async () => { calls.push("update-visit"); return true; },
    flagReview: async (_visit, reason) => { calls.push(`review:${reason}`); return true; },
  };
  const provider: IcloudVisitProvider = {
    read: async () => { calls.push("read"); return remote; },
    write: async (_calendar, _id, calendarData, condition) => {
      calls.push(`write:${condition.kind}`);
      remote = { kind: "present", calendarData, etag: '"v2"' };
      return { kind: "written", etag: '"v2"' };
    },
  };
  return { calls, store, provider };
}

test("records creation intent before writing and verifies the result", async () => {
  const { calls, store, provider } = fixture({ kind: "missing" });
  assert.equal(await syncIcloudVisit(visit, { kind: "new" }, calendarUrl, store, provider), "synced");
  assert.deepEqual(calls, ["read", "stage", "write:create", "read", "save"]);
});

test("never recreates an event missing after an interrupted creation", async () => {
  const { calls, store, provider } = fixture({ kind: "missing" });
  assert.equal(await syncIcloudVisit(visit, { kind: "creating", intendedTime: time }, calendarUrl, store, provider), "review");
  assert.deepEqual(calls, ["read", "review:unconfirmed-creation"]);
});

test("recovers an interrupted creation without a duplicate write", async () => {
  const { calls, store, provider } = fixture(event(visit.date, visit.time));
  assert.equal(await syncIcloudVisit(visit, { kind: "creating", intendedTime: time }, calendarUrl, store, provider), "synced");
  assert.deepEqual(calls, ["read", "save"]);
});

test("flags a changed remote version rather than updating the visit", async () => {
  const { calls, store, provider } = fixture(event("2026-07-02", "10:00"));
  provider.read = async () => {
    calls.push("read");
    return event("2026-07-02", "10:00", calls.length === 1 ? '"v1"' : '"v2"');
  };
  assert.equal(await syncIcloudVisit(visit, { kind: "synced", lastSyncedTime: time }, calendarUrl, store, provider), "review");
  assert.deepEqual(calls, ["read", "read", "review:review-conflict"]);
});

test("flags concurrent edits and deleted events without writing", async () => {
  const changed = fixture(event(visit.date, "12:00"));
  const local = { ...visit, time: "11:00" };
  assert.equal(await syncIcloudVisit(local, { kind: "synced", lastSyncedTime: time }, calendarUrl, changed.store, changed.provider), "review");
  assert.deepEqual(changed.calls, ["read", "review:review-conflict"]);
  const deleted = fixture({ kind: "missing" });
  assert.equal(await syncIcloudVisit(visit, { kind: "synced", lastSyncedTime: time }, calendarUrl, deleted.store, deleted.provider), "review");
  assert.deepEqual(deleted.calls, ["read", "review:deleted-event"]);
});

test("updates a linked calendar event using its observed version", async () => {
  const { calls, store, provider } = fixture(event(visit.date, visit.time));
  assert.equal(await syncIcloudVisit(
    { ...visit, time: "11:00" }, { kind: "synced", lastSyncedTime: time }, calendarUrl, store, provider,
  ), "synced");
  assert.deepEqual(calls, ["read", "write:update", "read", "save"]);
});

test("does not mark a conditional write conflict as synced", async () => {
  const { calls, store, provider } = fixture(event(visit.date, visit.time));
  provider.write = async () => { calls.push("write"); return { kind: "conflict" }; };
  assert.equal(await syncIcloudVisit(
    { ...visit, time: "11:00" }, { kind: "synced", lastSyncedTime: time }, calendarUrl, store, provider,
  ), "review");
  assert.deepEqual(calls, ["read", "write", "review:review-conflict"]);
});
