"use client";

import { buildCalendarFile, type CalendarExportVisit } from "@/lib/calendar";

export function CalendarExportButton({ visits }: { visits: CalendarExportVisit[] }) {
  function downloadCalendar() {
    const calendar = buildCalendarFile(visits);
    const url = URL.createObjectURL(new Blob([calendar], { type: "text/calendar;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "proquote-schedule.ics";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <button className="button button-secondary" type="button" onClick={downloadCalendar}>
      Download calendar (.ics)
    </button>
  );
}
