import type { CalendarExportVisit } from "./calendar";
import { normalizeVisitTime } from "./calendar-sync";
import { readIcloudEventData } from "./icloud-event-data";
import { planIcloudVisitSync } from "./icloud-sync-plan";
import type { ScheduledJobStatus } from "./scheduling";

type VisitTime = { date: string; time: string };
type Visit = CalendarExportVisit & { status: ScheduledJobStatus };
type Link =
  | { kind: "new" }
  | { kind: "creating"; intendedTime: VisitTime }
  | { kind: "synced"; lastSyncedTime: VisitTime };
type RemoteEvent =
  | { kind: "missing" }
  | { kind: "present"; etag: string; calendarData: string };

// Implementations must atomically check the business lease and the visit's
// original date, time and status before changing either the visit or its link.
export type IcloudVisitStore = {
  stageCreate(visit: Visit, intendedTime: VisitTime): Promise<boolean>;
  saveSynced(visit: Visit, time: VisitTime, etag: string): Promise<boolean>;
  updateVisit(visit: Visit, time: VisitTime, etag: string): Promise<boolean>;
  flagReview(visit: Visit, reason: string): Promise<boolean>;
};

export type IcloudVisitProvider = {
  read(calendarUrl: string, jobId: string): Promise<RemoteEvent>;
  write(
    calendarUrl: string,
    jobId: string,
    calendarData: string,
    condition: { kind: "create" } | { kind: "update"; etag: string },
  ): Promise<{ kind: "written"; etag: string | null } | { kind: "conflict" }>;
};

function sameTime(left: VisitTime, right: VisitTime): boolean {
  return left.date === right.date && left.time === right.time;
}

export async function syncIcloudVisit(
  visit: Visit,
  link: Link,
  calendarUrl: string,
  store: IcloudVisitStore,
  provider: IcloudVisitProvider,
): Promise<"synced" | "changed" | "review"> {
  async function review(reason: string): Promise<"review" | "changed"> {
    return await store.flagReview(visit, reason) ? "review" : "changed";
  }

  const remote = await provider.read(calendarUrl, visit.id);
  const localTime = normalizeVisitTime(visit.time);
  if (!localTime) return review("unsupported-time");
  const currentTime = { date: visit.date, time: localTime };

  if (link.kind === "creating") {
    if (remote.kind === "missing") return review("unconfirmed-creation");
    const parsed = readIcloudEventData(remote.calendarData, visit.id);
    if (
      parsed.kind !== "valid" || visit.status !== "scheduled" ||
      !sameTime(parsed.time, link.intendedTime) || !sameTime(currentTime, link.intendedTime)
    ) return review("unconfirmed-creation");
    return await store.saveSynced(visit, currentTime, remote.etag) ? "synced" : "changed";
  }

  const plan = planIcloudVisitSync(
    visit, link.kind === "synced" ? link.lastSyncedTime : null, remote,
  );
  if (plan.kind === "review") return review(plan.reason);
  if (plan.kind === "unchanged") {
    if (visit.status !== "scheduled") return "synced";
    return await store.saveSynced(visit, currentTime, plan.etag) ? "synced" : "changed";
  }
  if (plan.kind === "update-visit") {
    const latest = await provider.read(calendarUrl, visit.id);
    if (latest.kind !== "present" || latest.etag !== plan.etag) return review("review-conflict");
    return await store.updateVisit(visit, plan.time, plan.etag) ? "synced" : "changed";
  }
  if (plan.kind === "create" && !await store.stageCreate(visit, currentTime)) return "changed";

  const condition = plan.kind === "create"
    ? { kind: "create" as const }
    : { kind: "update" as const, etag: plan.etag };
  const written = await provider.write(calendarUrl, visit.id, plan.calendarData, condition);
  if (written.kind === "conflict") return review("review-conflict");
  const latest = await provider.read(calendarUrl, visit.id);
  if (latest.kind === "missing") return review("deleted-event");
  const parsed = readIcloudEventData(latest.calendarData, visit.id);
  if (parsed.kind !== "valid" || !sameTime(parsed.time, currentTime)) return review("review-conflict");
  return await store.saveSynced(visit, currentTime, latest.etag) ? "synced" : "changed";
}
