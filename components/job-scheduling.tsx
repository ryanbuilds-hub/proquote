"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  scheduleAcceptedQuote,
  updateScheduledJobStatus,
  type ActionResult,
} from "@/app/actions";
import {
  canTransitionScheduledJob,
  type ScheduledJobStatus,
} from "@/lib/scheduling";

type ExistingJob = {
  id: string;
  scheduled_date: string;
  scheduled_time: string;
  status: ScheduledJobStatus;
};

const statusLabels: Record<ScheduledJobStatus, string> = {
  scheduled: "Scheduled",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

const nextStatusLabels: Partial<Record<ScheduledJobStatus, string>> = {
  in_progress: "Start visit",
  completed: "Complete",
  cancelled: "Cancel visit",
};

export function QuoteJobScheduling({
  quoteId,
  quoteAccepted,
  existingJob,
}: {
  quoteId: string;
  quoteAccepted: boolean;
  existingJob: ExistingJob | null;
}) {
  const router = useRouter();
  const [date, setDate] = useState(existingJob?.scheduled_date ?? "");
  const [time, setTime] = useState(existingJob?.scheduled_time.slice(0, 5) ?? "");
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function saveVisit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(null);
    startTransition(async () => {
      const response = await scheduleAcceptedQuote(quoteId, date, time);
      setResult(response);
      if (response.ok) router.refresh();
    });
  }

  return (
    <section className="job-scheduling-panel">
      <h2>Schedule a visit</h2>
      {existingJob?.status === "completed" ? (
        <p className="job-scheduling-note">This visit is complete and can’t be rescheduled.</p>
      ) : existingJob?.status === "in_progress" ? (
        <p className="job-scheduling-note">
          Visit in progress · {existingJob.scheduled_date} at {existingJob.scheduled_time.slice(0, 5)}.
          Complete or cancel it from your agenda.
        </p>
      ) : !quoteAccepted ? (
        <p className="job-scheduling-note">Accept this quote before adding a visit to your agenda.</p>
      ) : (
        <>
          {existingJob?.status === "scheduled" && (
            <p className="job-scheduling-note">
              Currently scheduled for {existingJob.scheduled_date} at {existingJob.scheduled_time.slice(0, 5)}.
            </p>
          )}
          {existingJob?.status === "cancelled" && (
            <p className="job-scheduling-note">This visit was cancelled. Choose a new date and time to reschedule it.</p>
          )}
          <form className="job-scheduling-form" onSubmit={saveVisit}>
            <label>
              Visit date
              <input
                type="date"
                name="scheduled-date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                required
              />
            </label>
            <label>
              Start time
              <input
                type="time"
                name="scheduled-time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
                required
              />
            </label>
            <button className="button button-secondary" type="submit" disabled={pending || !date || !time}>
              {pending ? "Saving…" : existingJob ? "Reschedule visit" : "Add to schedule"}
            </button>
          </form>
        </>
      )}
      {result?.ok === false && <p className="form-message error-text" role="alert">{result.error}</p>}
      {result?.ok === true && <p className="form-message success-text" role="status">{result.message}</p>}
    </section>
  );
}

export function ScheduledJobStatusActions({
  jobId,
  status,
}: {
  jobId: string;
  status: ScheduledJobStatus;
}) {
  const router = useRouter();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const nextStatuses = (["in_progress", "completed", "cancelled"] as const).filter((nextStatus) =>
    canTransitionScheduledJob(status, nextStatus),
  );

  function updateStatus(nextStatus: ScheduledJobStatus) {
    setResult(null);
    startTransition(async () => {
      const response = await updateScheduledJobStatus(jobId, nextStatus);
      setResult(response);
      if (response.ok) router.refresh();
    });
  }

  return (
    <div className="job-status-actions">
      <div className="job-status-buttons" role="group" aria-label="Visit actions">
        {nextStatuses.map((nextStatus) => (
          <button
            className={nextStatus === "completed" ? "button button-primary" : "button button-secondary"}
            type="button"
            key={nextStatus}
            onClick={() => updateStatus(nextStatus)}
            disabled={pending}
          >
            {pending ? "Saving…" : nextStatusLabels[nextStatus] ?? statusLabels[nextStatus]}
          </button>
        ))}
      </div>
      {result?.ok === false && <p className="form-message error-text" role="alert">{result.error}</p>}
    </div>
  );
}
