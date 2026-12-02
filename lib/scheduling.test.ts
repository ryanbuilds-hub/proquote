import test from "node:test";
import assert from "node:assert/strict";
import {
  canTransitionScheduledJob,
  formatScheduleTime,
  getScheduleDayLabel,
  parseScheduleDate,
  parseScheduleTime,
} from "./scheduling";

test("validates calendar dates and 24-hour schedule times", () => {
  assert.equal(parseScheduleDate("2026-12-02"), "2026-12-02");
  assert.equal(parseScheduleDate("2026-02-30"), null);
  assert.equal(parseScheduleDate(""), null);
  assert.equal(parseScheduleTime("09:05"), "09:05");
  assert.equal(parseScheduleTime("23:59"), "23:59");
  assert.equal(parseScheduleTime("24:00"), null);
  assert.equal(parseScheduleTime("9:05"), null);
  assert.equal(parseScheduleTime("09:60"), null);
});

test("allows only useful job status transitions", () => {
  assert.equal(canTransitionScheduledJob("scheduled", "in_progress"), true);
  assert.equal(canTransitionScheduledJob("scheduled", "completed"), true);
  assert.equal(canTransitionScheduledJob("in_progress", "cancelled"), true);
  assert.equal(canTransitionScheduledJob("completed", "scheduled"), false);
  assert.equal(canTransitionScheduledJob("cancelled", "in_progress"), false);
  assert.equal(canTransitionScheduledJob("cancelled", "scheduled"), true);
});

test("labels today's and tomorrow's agenda groups and formats stored local time", () => {
  assert.equal(getScheduleDayLabel("2026-12-02", "2026-12-02"), "Today");
  assert.equal(getScheduleDayLabel("2026-12-03", "2026-12-02"), "Tomorrow");
  assert.equal(getScheduleDayLabel("2026-12-01", "2026-12-02"), "Needs an update");
  assert.equal(formatScheduleTime("09:30:00"), "09:30");
});
