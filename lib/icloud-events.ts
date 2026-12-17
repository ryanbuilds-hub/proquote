import { createIcloudFetch } from "./icloud-http";

const jobIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const maxEventBytes = 256 * 1024;

type EventRead =
  | { kind: "present"; etag: string; calendarData: string }
  | { kind: "missing" };

type EventWrite = { kind: "written"; etag: string | null } | { kind: "conflict" };

export class IcloudHttpError extends Error {
  constructor(readonly status: number) {
    super(`iCloud calendar request failed (HTTP ${status}).`);
  }
}

function eventUrl(calendarUrl: string, jobId: string): string {
  const calendar = new URL(calendarUrl);
  if (
    !jobIdPattern.test(jobId) ||
    !calendar.pathname.endsWith("/") ||
    calendar.search ||
    calendar.hash
  ) {
    throw new Error("Invalid iCloud calendar or visit identifier.");
  }
  return new URL(`${jobId.toLowerCase()}.ics`, calendar).toString();
}

function strongEtag(value: string | null): value is string {
  return value !== null && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value);
}

async function readLimitedBody(response: Response): Promise<string> {
  if (!response.body) throw new Error("iCloud returned an empty calendar event.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let result = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxEventBytes) throw new Error("The iCloud calendar event is too large.");
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    await reader.cancel();
  }
}

export function createIcloudEvents(authorization: string, transport: typeof fetch = fetch) {
  if (!authorization || /[\r\n]/.test(authorization)) {
    throw new Error("Invalid iCloud authorization.");
  }
  const safeFetch = createIcloudFetch(transport);

  return {
    async read(calendarUrl: string, jobId: string): Promise<EventRead> {
      const response = await safeFetch(eventUrl(calendarUrl, jobId), {
        method: "GET",
        headers: { authorization, accept: "text/calendar" },
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 404 || response.status === 410) return { kind: "missing" };
      if (!response.ok) throw new IcloudHttpError(response.status);
      const etag = response.headers.get("etag");
      if (!strongEtag(etag)) throw new Error("iCloud did not return a usable event version.");
      return { kind: "present", etag, calendarData: await readLimitedBody(response) };
    },

    async write(
      calendarUrl: string,
      jobId: string,
      calendarData: string,
      condition: { kind: "create" } | { kind: "update"; etag: string },
    ): Promise<EventWrite> {
      if (!calendarData || Buffer.byteLength(calendarData, "utf8") > maxEventBytes) {
        throw new Error("Invalid iCloud calendar event content.");
      }
      if (condition.kind === "update" && !strongEtag(condition.etag)) {
        throw new Error("A valid iCloud event version is required.");
      }
      const headers = new Headers({ authorization, "content-type": "text/calendar; charset=utf-8" });
      if (condition.kind === "create") headers.set("if-none-match", "*");
      else headers.set("if-match", condition.etag);
      const response = await safeFetch(eventUrl(calendarUrl, jobId), {
        method: "PUT",
        headers,
        body: calendarData,
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 412) return { kind: "conflict" };
      if (!response.ok) throw new IcloudHttpError(response.status);
      const etag = response.headers.get("etag");
      if (etag !== null && !strongEtag(etag)) throw new Error("iCloud returned an unusable event version.");
      return { kind: "written", etag };
    },
  };
}
