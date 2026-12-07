import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarExportButton } from "@/components/calendar-export-button";
import { ScheduledJobStatusActions } from "@/components/job-scheduling";
import type { CalendarExportVisit } from "@/lib/calendar";
import {
  formatScheduleDate,
  formatScheduleTime,
  getScheduleDayLabel,
  type ScheduledJobStatus,
} from "@/lib/scheduling";
import { requireWorkspace } from "@/lib/workspace";

type AgendaVisit = {
  id: string;
  quoteId: string;
  date: string;
  time: string;
  status: ScheduledJobStatus;
  quoteNumber: string;
  description: string;
  clientName: string;
};

function getTodayInDublin(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Dublin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export default async function SchedulePage() {
  const { supabase, business, hasWorkspaceAccess } = await requireWorkspace();
  if (!hasWorkspaceAccess) redirect("/billing?required=1");

  const { data: jobs, error: jobsError } = await supabase
    .from("scheduled_jobs")
    .select("id,quote_id,scheduled_date,scheduled_time,status")
    .eq("business_id", business.id)
    .in("status", ["scheduled", "in_progress"])
    .order("scheduled_date")
    .order("scheduled_time");
  if (jobsError) throw new Error(`Could not load schedule: ${jobsError.message}`);

  const quoteIds = [...new Set((jobs ?? []).map((job) => job.quote_id))];
  const { data: quotes, error: quotesError } = quoteIds.length
    ? await supabase
        .from("quotes")
        .select("id,client_id,quote_number,description")
        .eq("business_id", business.id)
        .in("id", quoteIds)
    : { data: [], error: null };
  if (quotesError) throw new Error(`Could not load scheduled quotes: ${quotesError.message}`);

  const clientIds = [...new Set((quotes ?? []).flatMap((quote) => quote.client_id ? [quote.client_id] : []))];
  const { data: clients, error: clientsError } = clientIds.length
    ? await supabase
        .from("clients")
        .select("id,name")
        .eq("business_id", business.id)
        .in("id", clientIds)
    : { data: [], error: null };
  if (clientsError) throw new Error(`Could not load scheduled clients: ${clientsError.message}`);

  const quoteById = new Map((quotes ?? []).map((quote) => [quote.id, quote]));
  const clientById = new Map((clients ?? []).map((client) => [client.id, client.name]));
  if ((quotes ?? []).length !== quoteIds.length) {
    throw new Error("Could not match every scheduled visit to its quote.");
  }

  const visits: AgendaVisit[] = (jobs ?? []).map((job) => {
    const quote = quoteById.get(job.quote_id);
    if (!quote) throw new Error("A scheduled visit is missing its quote.");
    return {
      id: job.id,
      quoteId: quote.id,
      date: job.scheduled_date,
      time: job.scheduled_time,
      status: job.status,
      quoteNumber: quote.quote_number,
      description: quote.description,
      clientName: quote.client_id ? clientById.get(quote.client_id) ?? "Client unavailable" : "No client linked",
    };
  });

  const groups = new Map<string, AgendaVisit[]>();
  for (const visit of visits) {
    const day = groups.get(visit.date) ?? [];
    day.push(visit);
    groups.set(visit.date, day);
  }
  const today = getTodayInDublin();
  const calendarVisits: CalendarExportVisit[] = visits.map(
    ({ id, date, time, quoteNumber, description, clientName }) => ({
      id,
      date,
      time,
      quoteNumber,
      description,
      clientName,
    }),
  );

  return (
    <div className="page-content schedule-page">
      <header className="page-heading schedule-heading">
        <div>
          <h1>Schedule</h1>
          <p className="muted">Your visits, grouped by day.</p>
        </div>
        <div className="schedule-heading-actions">
          {calendarVisits.length > 0 && <CalendarExportButton visits={calendarVisits} />}
          <Link className="button button-primary" href="/quotes">Find an accepted quote</Link>
        </div>
      </header>

      {calendarVisits.length > 0 && (
        <p className="schedule-calendar-note">
          The file includes client and quote details, with one-hour appointments in local time.
          It is a snapshot; download it again after changing your schedule.
        </p>
      )}

      {groups.size ? (
        <div className="schedule-agenda">
          {[...groups.entries()].map(([date, dayVisits]) => (
            <section className="schedule-day" key={date} aria-labelledby={`schedule-day-${date}`}>
              <header className="schedule-day-heading">
                <h2 id={`schedule-day-${date}`}>{getScheduleDayLabel(date, today)}</h2>
                <time dateTime={date}>{formatScheduleDate(date)}</time>
                <span>{dayVisits.length} {dayVisits.length === 1 ? "visit" : "visits"}</span>
              </header>
              <ol className="schedule-visit-list">
                {dayVisits.map((visit) => (
                  <li className="schedule-visit" key={visit.id}>
                    <time className="schedule-visit-time" dateTime={`${visit.date}T${visit.time}`}>
                      {formatScheduleTime(visit.time)}
                    </time>
                    <div className="schedule-visit-details">
                      <div className="schedule-visit-title">
                        <Link href={`/quotes/${visit.quoteId}`}>{visit.description}</Link>
                        <span className={`badge job-status-${visit.status}`}>{visit.status === "in_progress" ? "In progress" : "Scheduled"}</span>
                      </div>
                      <p>{visit.clientName} <span aria-hidden="true">·</span> {visit.quoteNumber}</p>
                    </div>
                    <ScheduledJobStatusActions jobId={visit.id} status={visit.status} />
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      ) : (
        <section className="schedule-empty">
          <h2>No visits on the agenda yet</h2>
          <p>Accept a quote, then choose a visit date and start time from its details.</p>
          <Link className="button button-secondary" href="/quotes">View quotes</Link>
        </section>
      )}
    </div>
  );
}
