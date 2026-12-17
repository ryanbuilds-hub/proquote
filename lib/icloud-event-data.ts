import ICAL from "ical.js";
import { normalizeVisitTime, resolveDublinVisitTime } from "./calendar-sync";
import type { CalendarExportVisit } from "./calendar";

type VisitTime = { date: string; time: string };
type EventReviewReason = "invalid-event" | "unsupported-event" | "unsupported-time";
type ParsedEvent =
  | { kind: "valid"; time: VisitTime; startMs: number; endMs: number }
  | { kind: "review"; reason: EventReviewReason };

const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const dublinFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Dublin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function visitTimeFromInstant(milliseconds: number): VisitTime {
  const parts = Object.fromEntries(
    dublinFormatter.formatToParts(new Date(milliseconds)).map(({ type, value }) => [type, value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

function propertyInstant(property: ICAL.Property): number | null {
  const value = property.getFirstValue();
  if (!(value instanceof ICAL.Time) || value.isDate || value.second !== 0) return null;
  const zone = property.getParameter("tzid");
  if (value.zone.tzid === "UTC" && !zone) return value.toUnixTime() * 1000;
  if (zone !== "Europe/Dublin") return null;
  const pad = (part: number) => String(part).padStart(2, "0");
  const resolution = resolveDublinVisitTime({
    date: `${String(value.year).padStart(4, "0")}-${pad(value.month)}-${pad(value.day)}`,
    time: `${pad(value.hour)}:${pad(value.minute)}`,
  });
  return resolution.kind === "valid" ? Date.parse(resolution.utc) : null;
}

function inspectEvent(data: string, jobId: string): {
  parsed: ParsedEvent;
  calendar?: ICAL.Component;
  event?: ICAL.Event;
} {
  if (!uuidPattern.test(jobId)) throw new Error("Invalid scheduled visit identifier.");
  let calendar: ICAL.Component;
  try {
    calendar = ICAL.Component.fromString(data);
  } catch {
    return { parsed: { kind: "review", reason: "invalid-event" } };
  }
  const components = calendar.getAllSubcomponents("vevent");
  if (calendar.name !== "vcalendar" || components.length !== 1) {
    return { parsed: { kind: "review", reason: "unsupported-event" } };
  }
  const component = components[0];
  const status = component.getFirstPropertyValue("status");
  if (
    component.getFirstPropertyValue("uid") !== `${jobId.toLowerCase()}@proquote` ||
    ["rrule", "rdate", "exdate", "recurrence-id", "duration", "attendee", "organizer"].some((name) => component.hasProperty(name)) ||
    (typeof status === "string" && status.toUpperCase() === "CANCELLED") ||
    component.getAllProperties("uid").length !== 1 ||
    component.getAllProperties("status").length > 1 ||
    component.getAllProperties("dtstart").length !== 1 ||
    component.getAllProperties("dtend").length !== 1
  ) {
    return { parsed: { kind: "review", reason: "unsupported-event" } };
  }
  try {
    const startMs = propertyInstant(component.getFirstProperty("dtstart")!);
    const endMs = propertyInstant(component.getFirstProperty("dtend")!);
    if (startMs === null || endMs === null || endMs <= startMs || endMs - startMs > 7 * 24 * 60 * 60 * 1000) {
      return { parsed: { kind: "review", reason: "unsupported-time" } };
    }
    const time = visitTimeFromInstant(startMs);
    const resolution = resolveDublinVisitTime(time);
    if (resolution.kind !== "valid" || Date.parse(resolution.utc) !== startMs) {
      return { parsed: { kind: "review", reason: "unsupported-time" } };
    }
    return { parsed: { kind: "valid", time, startMs, endMs }, calendar, event: new ICAL.Event(component) };
  } catch {
    return { parsed: { kind: "review", reason: "invalid-event" } };
  }
}

function utcTime(milliseconds: number): ICAL.Time {
  return ICAL.Time.fromJSDate(new Date(milliseconds), true);
}

function startInstant(time: VisitTime): number {
  const resolution = resolveDublinVisitTime(time);
  if (resolution.kind !== "valid") throw new Error("The visit time needs daylight-saving review.");
  return Date.parse(resolution.utc);
}

export function createIcloudEventData(visit: CalendarExportVisit, now = new Date()): string {
  if (!uuidPattern.test(visit.id) || !Number.isFinite(now.getTime())) {
    throw new Error("Invalid visit or calendar timestamp.");
  }
  const time = normalizeVisitTime(visit.time);
  if (!time) throw new Error("The scheduled visit time needs review.");
  const start = startInstant({ date: visit.date, time });
  const calendar = new ICAL.Component("vcalendar");
  calendar.addPropertyWithValue("version", "2.0");
  calendar.addPropertyWithValue("prodid", "-//ProQuote//Schedule//EN");
  const event = new ICAL.Event(new ICAL.Component("vevent"));
  event.uid = `${visit.id.toLowerCase()}@proquote`;
  event.startDate = utcTime(start);
  event.endDate = utcTime(start + 60 * 60 * 1000);
  event.summary = `${visit.clientName} - ${visit.description}`;
  event.description = `Quote: ${visit.quoteNumber}\n${visit.description}`;
  event.component.addPropertyWithValue("dtstamp", utcTime(now.getTime()));
  calendar.addSubcomponent(event.component);
  return `${calendar.toString()}\r\n`;
}

export function readIcloudEventData(data: string, jobId: string): ParsedEvent {
  return inspectEvent(data, jobId).parsed;
}

export function rescheduleIcloudEventData(data: string, jobId: string, time: VisitTime): string {
  const { parsed, calendar, event } = inspectEvent(data, jobId);
  if (parsed.kind !== "valid" || !calendar || !event) {
    throw new Error("The iCloud event needs review before it can be updated.");
  }
  const start = startInstant(time);
  event.startDate = utcTime(start);
  event.endDate = utcTime(start + parsed.endMs - parsed.startMs);
  return `${calendar.toString()}\r\n`;
}
