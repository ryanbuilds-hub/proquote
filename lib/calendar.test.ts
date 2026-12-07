import test from "node:test";
import assert from "node:assert/strict";
import { buildCalendarFile, type CalendarExportVisit } from "./calendar";

const visit: CalendarExportVisit = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  date: "2026-07-14",
  time: "09:30:00",
  quoteNumber: "Q-12, A",
  clientName: "Murphy Plumbing",
  description: "Boiler repair; seal\\valve\nSecond line",
};

test("exports a one-hour local calendar event with escaped text", () => {
  const calendar = buildCalendarFile([visit], new Date("2026-06-01T12:34:56.000Z"));

  assert.ok(calendar.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
  assert.ok(calendar.includes("DTSTAMP:20260601T123456Z\r\n"));
  assert.ok(calendar.includes("DTSTART:20260714T093000\r\n"));
  assert.ok(calendar.includes("DTEND:20260714T103000\r\n"));
  assert.ok(calendar.includes("SUMMARY:Murphy Plumbing - Boiler repair\\; seal\\\\valve\\nSecond line\r\n"));
  assert.ok(calendar.includes("DESCRIPTION:Quote: Q-12\\, A\\nBoiler repair\\; seal\\\\valve\\nSecond line\r\n"));
  assert.ok(calendar.endsWith("END:VCALENDAR\r\n"));
});

test("ends a visit on the next day when it crosses midnight", () => {
  const calendar = buildCalendarFile(
    [{ ...visit, date: "2026-12-31", time: "23:30" }],
    new Date("2026-12-01T00:00:00.000Z"),
  );

  assert.ok(calendar.includes("DTSTART:20261231T233000\r\n"));
  assert.ok(calendar.includes("DTEND:20270101T003000\r\n"));
});

test("folds long calendar lines without exceeding 75 UTF-8 bytes", () => {
  const calendar = buildCalendarFile(
    [{ ...visit, description: "€".repeat(80) }],
    new Date("2026-06-01T12:34:56.000Z"),
  );
  const physicalLines = calendar.split("\r\n").filter(Boolean);
  const byteEncoder = new TextEncoder();

  assert.ok(calendar.includes("\r\n "));
  for (const line of physicalLines) {
    assert.ok(byteEncoder.encode(line).length <= 75, `Line exceeds 75 bytes: ${line}`);
  }
});

test("rejects invalid visit dates and times", () => {
  assert.throws(
    () => buildCalendarFile([{ ...visit, time: "24:00" }]),
    /invalid calendar details/,
  );
});
