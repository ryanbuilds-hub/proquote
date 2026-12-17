import { parseScheduleDate, parseScheduleTime, type ScheduledJobStatus } from "./scheduling";

type VisitTime = {
  date: string;
  time: string;
};

type RemoteVisit =
  | { kind: "unlinked" }
  | { kind: "missing" }
  | { kind: "present"; time: VisitTime; lastSyncedTime: VisitTime };

type SyncDecision =
  | "create-calendar-event"
  | "update-calendar-event"
  | "update-scheduled-visit"
  | "unchanged"
  | "review-deleted-event"
  | "review-conflict"
  | "review-locked-visit";

type DublinTimeResolution =
  | { kind: "valid"; utc: string }
  | { kind: "nonexistent" }
  | { kind: "ambiguous" };

export function normalizeVisitTime(time: string): string | null {
  if (!/^\d{2}:\d{2}(?::00(?:\.0{1,6})?)?$/.test(time)) return null;
  return parseScheduleTime(time.slice(0, 5));
}

const dublinFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Dublin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function dublinParts(milliseconds: number): Record<string, string> {
  return Object.fromEntries(
    dublinFormatter.formatToParts(new Date(milliseconds)).map(({ type, value }) => [type, value]),
  );
}

function dublinOffset(milliseconds: number): number {
  const parts = dublinParts(milliseconds);
  const localAsUtc = new Date(0);
  localAsUtc.setUTCFullYear(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  localAsUtc.setUTCHours(Number(parts.hour), Number(parts.minute), Number(parts.second), 0);
  return localAsUtc.getTime() - milliseconds;
}

export function resolveDublinVisitTime(value: VisitTime): DublinTimeResolution {
  if (!validTime(value)) throw new Error("Invalid scheduled visit time.");
  const asUtc = Date.parse(`${value.date}T${value.time}:00.000Z`);
  const day = 24 * 60 * 60 * 1000;
  const firstYear = Date.parse("0001-01-01T00:00:00.000Z");
  const lastYear = Date.parse("+010000-01-01T00:00:00.000Z");
  const offsets = new Set(
    [-2, 0, 2]
      .map((days) => asUtc + days * day)
      .filter((sample) => sample >= firstYear && sample < lastYear)
      .map(dublinOffset),
  );
  const candidates = [...offsets]
    .map((offset) => asUtc - offset)
    .filter((candidate) => candidate >= firstYear && candidate < lastYear)
    .filter((candidate) => {
      const parts = dublinParts(candidate);
      const date = `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`;
      return date === value.date && `${parts.hour}:${parts.minute}` === value.time && parts.second === "00";
    });
  if (candidates.length === 0) return { kind: "nonexistent" };
  if (candidates.length > 1) return { kind: "ambiguous" };
  return { kind: "valid", utc: new Date(candidates[0]).toISOString() };
}

function validTime(value: VisitTime): boolean {
  return parseScheduleDate(value.date) !== null && parseScheduleTime(value.time) !== null;
}

function sameTime(left: VisitTime, right: VisitTime): boolean {
  return left.date === right.date && left.time === right.time;
}

export function decideCalendarSync(
  visit: VisitTime & { status: ScheduledJobStatus },
  remote: RemoteVisit,
): SyncDecision {
  if (!validTime(visit)) throw new Error("Invalid scheduled visit time.");
  if (remote.kind === "present" && (!validTime(remote.time) || !validTime(remote.lastSyncedTime))) {
    throw new Error("Invalid calendar event time.");
  }
  if (remote.kind === "missing") return "review-deleted-event";
  if (visit.status !== "scheduled") {
    if (
      remote.kind === "present" &&
      sameTime(visit, remote.time) &&
      sameTime(visit, remote.lastSyncedTime)
    ) return "unchanged";
    return "review-locked-visit";
  }
  if (remote.kind === "unlinked") return "create-calendar-event";
  if (sameTime(visit, remote.time)) return "unchanged";

  const localChanged = !sameTime(visit, remote.lastSyncedTime);
  const remoteChanged = !sameTime(remote.time, remote.lastSyncedTime);
  if (localChanged && remoteChanged) return "review-conflict";
  if (localChanged) return "update-calendar-event";
  if (remoteChanged) return "update-scheduled-visit";
  throw new Error("Calendar sync state is inconsistent.");
}
