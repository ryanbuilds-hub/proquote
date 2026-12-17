import test from "node:test";
import assert from "node:assert/strict";
import ICAL from "ical.js";
import { createIcloudEventData, readIcloudEventData, rescheduleIcloudEventData } from "./icloud-event-data";

const id = "12345678-1234-1234-1234-123456789abc";
const visit = { id, date: "2026-07-01", time: "09:30", quoteNumber: "Q1", description: "Repair", clientName: "Client" };

test("creates a Dublin visit in UTC and reads it back", () => {
  const data = createIcloudEventData(visit, new Date("2026-01-01T00:00:00Z"));
  assert.match(data, /DTSTART:20260701T083000Z/);
  assert.deepEqual(readIcloudEventData(data, id), {
    kind: "valid", time: { date: visit.date, time: visit.time },
    startMs: Date.parse("2026-07-01T08:30:00Z"), endMs: Date.parse("2026-07-01T09:30:00Z"),
  });
});

test("reschedules without removing other event properties or changing its duration", () => {
  const original = createIcloudEventData(visit).replace("SUMMARY:", "LOCATION:Workshop\r\nSUMMARY:");
  const data = rescheduleIcloudEventData(original, id, { date: "2026-12-01", time: "11:00" });
  const event = new ICAL.Event(ICAL.Component.fromString(data).getFirstSubcomponent("vevent")!);
  assert.equal(event.location, "Workshop");
  assert.equal(event.summary, "Client - Repair");
  assert.equal(event.startDate.toString(), "2026-12-01T11:00:00Z");
  assert.equal(event.endDate.toString(), "2026-12-01T12:00:00Z");
});

test("flags unsupported changes rather than guessing or altering a different event", () => {
  const original = createIcloudEventData(visit);
  assert.deepEqual(readIcloudEventData(original.replace("UID:", "RRULE:FREQ=DAILY\r\nUID:"), id), {
    kind: "review", reason: "unsupported-event",
  });
  assert.equal(readIcloudEventData(original, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa").kind, "review");
  assert.equal(readIcloudEventData(original.replace("DTSTART:20260701T083000Z", "DTSTART:20260701T083000"), id).kind, "review");
  assert.equal(readIcloudEventData(original.replace("UID:", "ATTENDEE:mailto:person@example.com\r\nUID:"), id).kind, "review");
  assert.equal(readIcloudEventData(original.replace("UID:", `UID:${id}@proquote\r\nUID:`), id).kind, "review");
  assert.throws(() => rescheduleIcloudEventData(original, id, { date: "2026-10-25", time: "01:30" }));
});

test("accepts Dublin timezone events but flags ambiguous and cancelled events", () => {
  const original = createIcloudEventData(visit);
  const dublin = original
    .replace("DTSTART:20260701T083000Z", "DTSTART;TZID=Europe/Dublin:20260701T093000")
    .replace("DTEND:20260701T093000Z", "DTEND;TZID=Europe/Dublin:20260701T103000");
  assert.equal(readIcloudEventData(dublin, id).kind, "valid");
  const rescheduled = rescheduleIcloudEventData(dublin, id, { date: "2026-12-01", time: "11:00" });
  assert.equal(readIcloudEventData(rescheduled, id).kind, "valid");
  const ambiguous = dublin.replace("20260701T093000", "20261025T013000");
  assert.equal(readIcloudEventData(ambiguous, id).kind, "review");
  assert.equal(readIcloudEventData(original.replace("UID:", "STATUS:cancelled\r\nUID:"), id).kind, "review");
});
