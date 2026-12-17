import test from "node:test";
import assert from "node:assert/strict";
import { createIcloudEventData, readIcloudEventData } from "./icloud-event-data";
import { createGoogleCalendarEvents, listGoogleCalendars } from "./google-calendar-events";
import { syncIcloudVisit, type IcloudVisitStore } from "./icloud-sync-visit";

const visit = {
  id: "12345678-1234-1234-1234-123456789abc", date: "2026-07-01", time: "09:30",
  quoteNumber: "Q1", description: "Repair", clientName: "Client",
};
const id = visit.id.replaceAll("-", "");
const ics = createIcloudEventData(visit);

test("Google events use deterministic IDs and only change times on updates", async () => {
  const requests: Request[] = [];
  const provider = createGoogleCalendarEvents("token", async (input, init) => {
    requests.push(new Request(input, init));
    return Response.json({ etag: '"v2"' });
  });
  assert.deepEqual(await provider.write("primary", visit.id, ics, { kind: "create" }), { kind: "written", etag: '"v2"' });
  const create = requests[0];
  assert.equal(create.url, "https://www.googleapis.com/calendar/v3/calendars/primary/events");
  assert.equal(create.method, "POST");
  const body = await create.json();
  assert.equal(body.id, id);
  assert.equal(body.extendedProperties.private.proquoteVisit, visit.id);
  assert.equal(body.start.dateTime, "2026-07-01T08:30:00.000Z");
  assert.deepEqual(await provider.write("primary", visit.id, ics, { kind: "update", etag: '"v1"' }), { kind: "written", etag: '"v2"' });
  const update = requests[1];
  assert.equal(update.method, "PATCH");
  assert.equal(update.headers.get("if-match"), '"v1"');
  assert.deepEqual(Object.keys(await update.json()).sort(), ["end", "start"]);
});

test("lists owned calendars across pages and encodes the selected calendar ID", async () => {
  const calls: string[] = [];
  const result = await listGoogleCalendars("token", async (input) => {
    const url = new URL(String(input));
    calls.push(url.searchParams.get("pageToken") ?? "");
    return Response.json(url.searchParams.has("pageToken")
      ? { items: [{ id: "shared@example.com", accessRole: "writer", summary: "Shared" }] }
      : { nextPageToken: "page 2", items: [{ id: "my-calendar@example.com", accessRole: "owner", summary: " Work " }] });
  });
  assert.deepEqual(calls, ["", "page 2"]);
  assert.deepEqual(result, [{ id: "my-calendar@example.com", name: "Work" }]);
  const provider = createGoogleCalendarEvents("token", async (input) => {
    assert.equal(String(input), `https://www.googleapis.com/calendar/v3/calendars/my-calendar%40example.com/events/${id}`);
    return new Response(null, { status: 404 });
  });
  assert.deepEqual(await provider.read("my-calendar@example.com", visit.id), { kind: "missing" });
  await assert.rejects(() => provider.read("..", visit.id));
});

test("reads only marked single events and recognises deletion", async () => {
  let event: Record<string, unknown> = {
    id, etag: '"v1"', extendedProperties: { private: { proquoteVisit: visit.id } },
    start: { dateTime: "2026-07-01T09:30:00+01:00" }, end: { dateTime: "2026-07-01T10:30:00+01:00" },
  };
  let status = 200;
  const provider = createGoogleCalendarEvents("token", async () => Response.json(event, { status }));
  const remote = await provider.read("primary", visit.id);
  assert.equal(remote.kind, "present");
  if (remote.kind !== "present") throw new Error("Expected an event.");
  assert.deepEqual(readIcloudEventData(remote.calendarData, visit.id), {
    kind: "valid", time: { date: visit.date, time: visit.time },
    startMs: Date.parse("2026-07-01T08:30:00Z"), endMs: Date.parse("2026-07-01T09:30:00Z"),
  });
  event = { ...event, extendedProperties: {} };
  const unrelated = await provider.read("primary", visit.id);
  assert.equal(unrelated.kind, "present");
  if (unrelated.kind !== "present") throw new Error("Expected an event.");
  assert.equal(readIcloudEventData(unrelated.calendarData, visit.id).kind, "review");
  event = { ...event, status: "cancelled" };
  assert.deepEqual(await provider.read("primary", visit.id), { kind: "missing" });
  status = 404;
  assert.deepEqual(await provider.read("primary", visit.id), { kind: "missing" });
});

test("conditional update and duplicate insert conflicts do not report success", async () => {
  for (const status of [409, 412]) {
    const provider = createGoogleCalendarEvents("token", async () => new Response(null, { status }));
    assert.deepEqual(await provider.write("primary", visit.id, ics, { kind: "update", etag: '"old"' }), { kind: "conflict" });
  }
});

test("Google changes reschedule linked visits while deletions and simultaneous edits require review", async () => {
  const calls: string[] = [];
  const store: IcloudVisitStore = {
    stageCreate: async () => { calls.push("stage"); return true; },
    saveSynced: async () => { calls.push("save"); return true; },
    updateVisit: async (_visit, time) => { calls.push(`update:${time.date}:${time.time}`); return true; },
    flagReview: async (_visit, reason) => { calls.push(`review:${reason}`); return true; },
  };
  let status = 200;
  const provider = createGoogleCalendarEvents("token", async () => status === 404
    ? new Response(null, { status })
    : Response.json({
      id, etag: '"v1"', extendedProperties: { private: { proquoteVisit: visit.id } },
      start: { dateTime: "2026-07-02T10:00:00+01:00" }, end: { dateTime: "2026-07-02T11:00:00+01:00" },
    }));
  const scheduled = { ...visit, status: "scheduled" as const };
  const link = { kind: "synced" as const, lastSyncedTime: { date: visit.date, time: visit.time } };
  assert.equal(await syncIcloudVisit(scheduled, link, "primary", store, provider), "synced");
  assert.deepEqual(calls, ["update:2026-07-02:10:00"]);
  calls.length = 0;
  assert.equal(await syncIcloudVisit({ ...scheduled, time: "11:00" }, link, "primary", store, provider), "review");
  assert.deepEqual(calls, ["review:review-conflict"]);
  calls.length = 0;
  status = 404;
  assert.equal(await syncIcloudVisit(scheduled, link, "primary", store, provider), "review");
  assert.deepEqual(calls, ["review:deleted-event"]);
});

test("Google recurrence and ambiguous Dublin times are not imported", async () => {
  let event: Record<string, unknown> = {
    id, etag: '"v1"', extendedProperties: { private: { proquoteVisit: visit.id } },
    start: { dateTime: "2026-07-01T09:30:00+01:00" }, end: { dateTime: "2026-07-01T10:30:00+01:00" },
    recurrence: ["RRULE:FREQ=DAILY"],
  };
  const provider = createGoogleCalendarEvents("token", async () => Response.json(event));
  const recurring = await provider.read("primary", visit.id);
  assert.equal(recurring.kind, "present");
  if (recurring.kind !== "present") throw new Error("Expected an event.");
  assert.equal(readIcloudEventData(recurring.calendarData, visit.id).kind, "review");

  event = {
    ...event, recurrence: undefined,
    start: { dateTime: "2026-10-25T01:30:00+01:00" },
    end: { dateTime: "2026-10-25T02:30:00+00:00" },
  };
  const ambiguous = await provider.read("primary", visit.id);
  assert.equal(ambiguous.kind, "present");
  if (ambiguous.kind !== "present") throw new Error("Expected an event.");
  assert.equal(readIcloudEventData(ambiguous.calendarData, visit.id).kind, "review");
});
