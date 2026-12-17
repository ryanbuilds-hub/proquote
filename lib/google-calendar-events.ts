import ICAL from "ical.js";
import { readIcloudEventData } from "./icloud-event-data";
import type { IcloudVisitProvider } from "./icloud-sync-visit";

const api = "https://www.googleapis.com/calendar/v3/calendars";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const rfc3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;

export class GoogleCalendarHttpError extends Error {
  constructor(readonly status: number) {
    super(`Google Calendar request failed (HTTP ${status}).`);
  }
}

function eventId(jobId: string): string {
  if (!uuid.test(jobId)) throw new Error("Invalid scheduled visit identifier.");
  return jobId.replaceAll("-", "").toLowerCase();
}

function calendar(value: string): string {
  if (!value || value === "." || value === ".." || value.length > 1024 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error("Invalid Google calendar identifier.");
  }
  return `${api}/${encodeURIComponent(value)}/events`;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function instant(value: unknown): number | null {
  const dateTime = record(value)?.dateTime;
  if (typeof dateTime !== "string" || !rfc3339.test(dateTime)) return null;
  const time = Date.parse(dateTime);
  return Number.isFinite(time) && time % 60_000 === 0 ? time : null;
}

// An unsupported event is deliberately passed to the existing review path.
const unsupportedEvent = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n";

function calendarData(value: unknown, jobId: string, resourceId: string): string {
  const event = record(value);
  const properties = record(record(event?.extendedProperties)?.private);
  if (
    !event || event.id !== resourceId || properties?.proquoteVisit !== jobId.toLowerCase() ||
    event.recurringEventId || event.recurrence || event.attendees ||
    (event.eventType && event.eventType !== "default")
  ) return unsupportedEvent;
  const start = instant(event.start);
  const end = instant(event.end);
  if (start === null || end === null) return unsupportedEvent;
  const calendar = new ICAL.Component("vcalendar");
  calendar.addPropertyWithValue("version", "2.0");
  const component = new ICAL.Event(new ICAL.Component("vevent"));
  component.uid = `${jobId.toLowerCase()}@proquote`;
  component.startDate = ICAL.Time.fromJSDate(new Date(start), true);
  component.endDate = ICAL.Time.fromJSDate(new Date(end), true);
  calendar.addSubcomponent(component.component);
  return calendar.toString();
}

function strongEtag(value: string | null): value is string {
  return value !== null && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value);
}

async function json(response: Response): Promise<unknown> {
  const length = response.headers.get("content-length");
  if (length && Number(length) > 256 * 1024) throw new Error("Google Calendar response is too large.");
  if (!response.body) throw new Error("Google Calendar returned an empty response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let content = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 256 * 1024) throw new Error("Google Calendar response is too large.");
      content += decoder.decode(value, { stream: true });
    }
    return JSON.parse(content + decoder.decode()) as unknown;
  } finally {
    await reader.cancel();
  }
}

export async function listGoogleCalendars(
  accessToken: string, transport: typeof fetch = fetch,
): Promise<{ id: string; name: string }[]> {
  if (!accessToken || /[\x00-\x20\x7f]/.test(accessToken)) throw new Error("Invalid Google access token.");
  const calendars: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  let pageToken: string | undefined;
  for (let page = 0; page < 4; page += 1) {
    const url = new URL("https://www.googleapis.com/calendar/v3/users/me/calendarList");
    url.searchParams.set("maxResults", "250");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await transport(url, {
      headers: { authorization: `Bearer ${accessToken}` },
      redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new GoogleCalendarHttpError(response.status);
    const data = record(await json(response));
    if (!data || !Array.isArray(data.items)) throw new Error("Google Calendar returned an invalid calendar list.");
    for (const item of data.items) {
      const entry = record(item);
      if (!entry || entry.accessRole !== "owner" || entry.deleted === true) continue;
      if (typeof entry.id !== "string" || seen.has(entry.id)) throw new Error("Google Calendar returned an invalid calendar identifier.");
      calendar(entry.id);
      seen.add(entry.id);
      calendars.push({
        id: entry.id,
        name: typeof entry.summary === "string" && entry.summary.trim()
          ? entry.summary.trim().slice(0, 200) : "Unnamed calendar",
      });
    }
    if (!data.nextPageToken) return calendars;
    if (typeof data.nextPageToken !== "string" || data.nextPageToken.length > 4096) {
      throw new Error("Google Calendar returned an invalid page token.");
    }
    pageToken = data.nextPageToken;
  }
  throw new Error("Google Calendar returned too many calendars.");
}

export function createGoogleCalendarEvents(
  accessToken: string, transport: typeof fetch = fetch, resourceId?: string,
): IcloudVisitProvider {
  if (!accessToken || /[\x00-\x20\x7f]/.test(accessToken)) throw new Error("Invalid Google access token.");
  if (resourceId !== undefined && !/^[0-9a-v]{5,1024}$/.test(resourceId)) {
    throw new Error("Invalid Google Calendar event identifier.");
  }

  async function request(url: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${accessToken}`);
    return transport(url, { ...init, headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
  }

  return {
    async read(calendarUrl, jobId) {
      const id = resourceId ?? eventId(jobId);
      eventId(jobId);
      const response = await request(`${calendar(calendarUrl)}/${id}`);
      if (response.status === 404 || response.status === 410) return { kind: "missing" };
      if (response.status === 304) throw new Error("Google Calendar returned an unexpected cached response.");
      if (!response.ok) throw new GoogleCalendarHttpError(response.status);
      const event = await json(response);
      if (record(event)?.status === "cancelled") return { kind: "missing" };
      const etag = response.headers.get("etag") ?? record(event)?.etag;
      if (typeof etag !== "string" || !strongEtag(etag)) throw new Error("Google Calendar did not return a usable event version.");
      return { kind: "present", etag, calendarData: calendarData(event, jobId, id) };
    },
    async write(calendarUrl, jobId, data, condition) {
      const eventsUrl = calendar(calendarUrl);
      const id = resourceId ?? eventId(jobId);
      eventId(jobId);
      const parsed = readIcloudEventData(data, jobId);
      if (parsed.kind !== "valid") throw new Error("The calendar event needs review.");
      const start = { dateTime: new Date(parsed.startMs).toISOString() };
      const end = { dateTime: new Date(parsed.endMs).toISOString() };
      const headers = new Headers({ "content-type": "application/json" });
      let body: Record<string, unknown> = { start, end };
      if (condition.kind === "create") {
        const event = ICAL.Component.fromString(data).getFirstSubcomponent("vevent");
        body = {
          ...body, id, summary: event?.getFirstPropertyValue("summary"),
          description: event?.getFirstPropertyValue("description"),
          extendedProperties: { private: { proquoteVisit: jobId.toLowerCase() } },
        };
      } else {
        if (!strongEtag(condition.etag)) throw new Error("A valid Google Calendar event version is required.");
        headers.set("if-match", condition.etag);
      }
      const response = await request(condition.kind === "create" ? eventsUrl : `${eventsUrl}/${id}`, {
        method: condition.kind === "create" ? "POST" : "PATCH",
        headers, body: JSON.stringify(body),
      });
      if (response.status === 409 || response.status === 412) return { kind: "conflict" };
      if (!response.ok) throw new GoogleCalendarHttpError(response.status);
      const result = await json(response);
      const etag = response.headers.get("etag") ?? record(result)?.etag ?? null;
      if (etag !== null && (typeof etag !== "string" || !strongEtag(etag))) {
        throw new Error("Google Calendar returned an unusable event version.");
      }
      return { kind: "written", etag };
    },
  };
}
