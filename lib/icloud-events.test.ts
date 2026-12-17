import test from "node:test";
import assert from "node:assert/strict";
import { createIcloudEvents } from "./icloud-events";

const calendar = "https://p12-caldav.icloud.com/account/calendar/";
const job = "12345678-1234-1234-1234-123456789abc";

test("writes only the linked visit using conditional create and update", async () => {
  const seen: { url: string; method: string; condition: string | null; body: string }[] = [];
  const transport: typeof fetch = async (input) => {
    const request = input as Request;
    seen.push({
      url: request.url,
      method: request.method,
      condition: request.headers.get("if-match") ?? request.headers.get("if-none-match"),
      body: await request.text(),
    });
    return new Response(null, { status: 204, headers: { etag: '"next"' } });
  };
  const events = createIcloudEvents("Basic test", transport);
  assert.deepEqual(await events.write(calendar, job, "BEGIN:VCALENDAR", { kind: "create" }), {
    kind: "written", etag: '"next"',
  });
  await events.write(calendar, job, "updated", { kind: "update", etag: '"previous"' });
  assert.deepEqual(seen, [
    { url: `${calendar}${job}.ics`, method: "PUT", condition: "*", body: "BEGIN:VCALENDAR" },
    { url: `${calendar}${job}.ics`, method: "PUT", condition: '"previous"', body: "updated" },
  ]);
});

test("returns a conflict instead of overwriting a concurrent change", async () => {
  const events = createIcloudEvents("Basic test", async () => new Response(null, { status: 412 }));
  assert.deepEqual(await events.write(calendar, job, "event", { kind: "update", etag: '"old"' }), {
    kind: "conflict",
  });
});

test("reads a versioned event and distinguishes deletion from provider failures", async () => {
  const events = createIcloudEvents("Basic test", async () =>
    new Response("calendar data", { headers: { etag: '"current"' } }));
  assert.deepEqual(await events.read(calendar, job), {
    kind: "present", etag: '"current"', calendarData: "calendar data",
  });
  const missing = createIcloudEvents("Basic test", async () => new Response(null, { status: 404 }));
  assert.deepEqual(await missing.read(calendar, job), { kind: "missing" });
  const failed = createIcloudEvents("Basic test", async () => new Response(null, { status: 503 }));
  await assert.rejects(() => failed.read(calendar, job), /HTTP 503/);
});

test("rejects unsafe URLs, versions, and oversized event bodies", async () => {
  let requests = 0;
  const events = createIcloudEvents("Basic test", async () => {
    requests += 1;
    return new Response("x".repeat(256 * 1024 + 1), { headers: { etag: '"etag"' } });
  });
  await assert.rejects(() => events.read("https://example.com/", job));
  await assert.rejects(() => events.read(calendar, "../event"));
  await assert.rejects(() => events.write(calendar, job, "event", { kind: "update", etag: 'W/"weak"' }));
  assert.equal(requests, 0);
  await assert.rejects(() => events.read(calendar, job), /too large/);
});
