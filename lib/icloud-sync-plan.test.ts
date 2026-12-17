import test from "node:test";
import assert from "node:assert/strict";
import { createIcloudEventData } from "./icloud-event-data";
import { planIcloudVisitSync } from "./icloud-sync-plan";

const visit = {
  id: "12345678-1234-1234-1234-123456789abc", date: "2026-07-01", time: "09:30",
  quoteNumber: "Q1", description: "Repair", clientName: "Client", status: "scheduled" as const,
};
const baseline = { date: visit.date, time: visit.time };
const event = (date: string, time: string) => ({
  kind: "present" as const, etag: '"v1"', calendarData: createIcloudEventData({ ...visit, date, time }),
});

test("plans creation only when an unlinked event is absent", () => {
  assert.equal(planIcloudVisitSync(visit, null, { kind: "missing" }).kind, "create");
  assert.deepEqual(planIcloudVisitSync(visit, null, event(visit.date, visit.time)), {
    kind: "review", reason: "unconfirmed-event",
  });
});

test("plans directional updates with versions and local compare-and-swap values", () => {
  const remoteChange = planIcloudVisitSync(visit, baseline, event("2026-07-02", "10:00"));
  assert.deepEqual(remoteChange, {
    kind: "update-visit", time: { date: "2026-07-02", time: "10:00" }, expectedTime: baseline, etag: '"v1"',
  });
  const localChange = planIcloudVisitSync({ ...visit, time: "11:00" }, baseline, event(visit.date, visit.time));
  assert.equal(localChange.kind, "update-calendar");
  if (localChange.kind === "update-calendar") assert.equal(localChange.etag, '"v1"');
});

test("flags deletions, concurrent changes and locked visits", () => {
  assert.deepEqual(planIcloudVisitSync(visit, baseline, { kind: "missing" }), {
    kind: "review", reason: "deleted-event",
  });
  assert.equal(
    planIcloudVisitSync({ ...visit, time: "11:00" }, baseline, event(visit.date, "12:00")).kind,
    "review",
  );
  assert.equal(
    planIcloudVisitSync({ ...visit, status: "in_progress" }, baseline, event("2026-07-02", "10:00")).kind,
    "review",
  );
  assert.equal(
    planIcloudVisitSync({ ...visit, time: "09:30:45" }, baseline, event(visit.date, visit.time)).kind,
    "review",
  );
  assert.equal(
    planIcloudVisitSync({ ...visit, date: "2026-10-25", time: "01:30" }, null, { kind: "missing" }).kind,
    "review",
  );
});
