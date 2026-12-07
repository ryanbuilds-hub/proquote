import { parseScheduleDate, parseScheduleTime } from "./scheduling";

export type CalendarExportVisit = {
  id: string;
  date: string;
  time: string;
  quoteNumber: string;
  description: string;
  clientName: string;
};

const VISIT_DURATION_MS = 60 * 60 * 1000;
const encoder = new TextEncoder();

function escapeCalendarText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldCalendarLine(line: string): string {
  let folded = "";
  let current = "";
  let byteLength = 0;

  for (const character of line) {
    const characterBytes = encoder.encode(character).length;
    if (byteLength + characterBytes > 75) {
      folded += `${current}\r\n `;
      current = "";
      byteLength = 1;
    }
    current += character;
    byteLength += characterBytes;
  }

  return folded + current;
}

function formatFloatingDateTime(value: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return [
    String(value.getUTCFullYear()).padStart(4, "0"),
    pad(value.getUTCMonth() + 1),
    pad(value.getUTCDate()),
  ].join("") + `T${pad(value.getUTCHours())}${pad(value.getUTCMinutes())}${pad(value.getUTCSeconds())}`;
}

function formatUtcTimestamp(value: Date): string {
  return value.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export function buildCalendarFile(
  visits: readonly CalendarExportVisit[],
  generatedAt = new Date(),
): string {
  if (Number.isNaN(generatedAt.getTime())) {
    throw new Error("A valid calendar export timestamp is required.");
  }

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ProQuote//Schedule//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:ProQuote Schedule",
  ];
  const stamp = formatUtcTimestamp(generatedAt);

  for (const visit of visits) {
    const date = parseScheduleDate(visit.date);
    const time = parseScheduleTime(visit.time.slice(0, 5));
    if (!date || !time || !/^[\da-f-]{36}$/i.test(visit.id)) {
      throw new Error("A scheduled visit has invalid calendar details.");
    }

    // Keep schedule times as local floating times; businesses do not store a timezone.
    const start = new Date(`${date}T${time}:00.000Z`);
    const end = new Date(start.getTime() + VISIT_DURATION_MS);
    const summary = `${visit.clientName} - ${visit.description}`;
    const details = `Quote: ${visit.quoteNumber}\n${visit.description}`;

    lines.push(
      "BEGIN:VEVENT",
      `UID:${visit.id}@proquote`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${formatFloatingDateTime(start)}`,
      `DTEND:${formatFloatingDateTime(end)}`,
      `SUMMARY:${escapeCalendarText(summary)}`,
      `DESCRIPTION:${escapeCalendarText(details)}`,
      "STATUS:CONFIRMED",
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldCalendarLine).join("\r\n")}\r\n`;
}
