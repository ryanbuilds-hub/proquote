import type { CalendarExportVisit } from "./calendar";
import { decideCalendarSync, normalizeVisitTime, resolveDublinVisitTime } from "./calendar-sync";
import { createIcloudEventData, readIcloudEventData, rescheduleIcloudEventData } from "./icloud-event-data";
import type { ScheduledJobStatus } from "./scheduling";

type VisitTime = { date: string; time: string };
type RemoteEvent = { kind: "missing" } | { kind: "present"; etag: string; calendarData: string };

export type IcloudSyncPlan =
  | { kind: "create"; calendarData: string }
  | { kind: "update-calendar"; calendarData: string; etag: string }
  | { kind: "update-visit"; time: VisitTime; expectedTime: VisitTime; etag: string }
  | { kind: "unchanged"; etag: string }
  | { kind: "review"; reason: string };

export function planIcloudVisitSync(
  visit: CalendarExportVisit & { status: ScheduledJobStatus },
  lastSyncedTime: VisitTime | null,
  remote: RemoteEvent,
): IcloudSyncPlan {
  const time = normalizeVisitTime(visit.time);
  if (!time) return { kind: "review", reason: "unsupported-time" };
  const localTime = { date: visit.date, time };
  if (resolveDublinVisitTime(localTime).kind !== "valid") {
    return { kind: "review", reason: "unsupported-time" };
  }

  if (!lastSyncedTime) {
    if (remote.kind === "present") return { kind: "review", reason: "unconfirmed-event" };
    const decision = decideCalendarSync({ ...localTime, status: visit.status }, { kind: "unlinked" });
    if (decision !== "create-calendar-event") return { kind: "review", reason: decision };
    return { kind: "create", calendarData: createIcloudEventData(visit) };
  }

  if (remote.kind === "missing") return { kind: "review", reason: "deleted-event" };
  const parsed = readIcloudEventData(remote.calendarData, visit.id);
  if (parsed.kind === "review") return parsed;
  const decision = decideCalendarSync(
    { ...localTime, status: visit.status },
    { kind: "present", time: parsed.time, lastSyncedTime },
  );
  switch (decision) {
    case "unchanged":
      return { kind: "unchanged", etag: remote.etag };
    case "update-calendar-event":
      return {
        kind: "update-calendar",
        calendarData: rescheduleIcloudEventData(remote.calendarData, visit.id, localTime),
        etag: remote.etag,
      };
    case "update-scheduled-visit":
      return { kind: "update-visit", time: parsed.time, expectedTime: localTime, etag: remote.etag };
    default:
      return { kind: "review", reason: decision };
  }
}
