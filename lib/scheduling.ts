import { parseFollowUpDate } from "@/lib/quote-follow-up";

export const scheduledJobStatuses = [
  "scheduled",
  "in_progress",
  "completed",
  "cancelled",
] as const;

export type ScheduledJobStatus = (typeof scheduledJobStatuses)[number];

export function isScheduledJobStatus(value: string): value is ScheduledJobStatus {
  return scheduledJobStatuses.some((status) => status === value);
}

export function parseScheduleDate(value: string): string | null {
  const parsed = parseFollowUpDate(value);
  return typeof parsed === "string" ? parsed : null;
}

export function parseScheduleTime(value: string): string | null {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
}

export function canTransitionScheduledJob(
  current: ScheduledJobStatus,
  next: ScheduledJobStatus,
): boolean {
  if (current === next || current === "completed") return false;
  if (current === "cancelled") return next === "scheduled";
  if (current === "scheduled") {
    return next === "in_progress" || next === "completed" || next === "cancelled";
  }
  return next === "completed" || next === "cancelled";
}

export function formatScheduleDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function getScheduleDayLabel(value: string, today: string): string {
  if (value === today) return "Today";
  const [year, month, day] = today.split("-").map(Number);
  const tomorrow = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  if (value === tomorrow) return "Tomorrow";
  if (value < today) return "Needs an update";
  return formatScheduleDate(value);
}

export function formatScheduleTime(value: string): string {
  return value.slice(0, 5);
}
