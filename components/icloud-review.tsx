"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reviewIcloudVisit } from "@/app/icloud-actions";
import { reviewGoogleVisit } from "@/app/google-calendar-actions";

type Review = {
  jobId: string;
  quoteId: string;
  description: string;
  status: string;
  reason: string | null;
  scheduled: boolean;
};

function explanation(status: string, reason: string | null, label: string): string {
  if (status === "review_deleted") return `This event is missing from ${label}. The ProQuote visit was not cancelled.`;
  if (reason === "unconfirmed-creation") return `Creation could not be confirmed. Check ${label} before trying again.`;
  if (status === "review_conflict") return "The calendar and ProQuote may have different changes. Check both before rechecking.";
  if (status === "review_locked") return "This visit is no longer scheduled and cannot be moved automatically.";
  return "This calendar event has changes that need a manual check.";
}

export function IcloudReview({ reviews, provider = "icloud" }: { reviews: Review[]; provider?: "icloud" | "google" }) {
  const label = provider === "google" ? "Google Calendar" : "iCloud";
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmJob, setConfirmJob] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function act(jobId: string, operation: "recheck" | "recreate") {
    setError("");
    setMessage("");
    startTransition(async () => {
      const result = await (provider === "google" ? reviewGoogleVisit : reviewIcloudVisit)(jobId, operation);
      if (!result.ok) setError(result.error);
      else {
        setConfirmJob("");
        setMessage(result.message);
        router.refresh();
      }
    });
  }

  if (!reviews.length && !message) return null;
  return (
    <section className="settings-section" aria-labelledby={`${provider}-calendar-review-heading`}>
      <header className="page-heading">
        <div className="calendar-action-row">
          <h2 id={`${provider}-calendar-review-heading`}>{label} visits to review</h2>
          <p className="muted">Check the visit in ProQuote and {label}, then ask us to check again.</p>
        </div>
      </header>
      <div className="panel form-stack">
        {reviews.map((review) => (
          <div className="form-stack" key={review.jobId}>
            <p><strong><Link href={`/quotes/${review.quoteId}`}>{review.description}</Link></strong><br />{explanation(review.status, review.reason, label)}</p>
            <div>
              <button type="button" className="button button-secondary" disabled={pending} onClick={() => act(review.jobId, "recheck")}>
                {pending ? "Saving…" : "Recheck on next sync"}
              </button>
              {(review.status === "review_deleted" || review.reason === "unconfirmed-creation") && review.scheduled && (
                confirmJob === review.jobId ? (
                  <><button type="button" className="button button-secondary" disabled={pending} onClick={() => act(review.jobId, "recreate")}>
                    Confirm recreate in {label}
                  </button><button type="button" className="button button-secondary" disabled={pending} onClick={() => setConfirmJob("")}>Cancel</button></>
                ) : (
                  <><button type="button" className="button button-secondary" disabled={pending} onClick={() => setConfirmJob(review.jobId)}>
                    Recreate in {label}
                  </button></>
                )
              )}
            </div>
          </div>
        ))}
        {error && <p className="form-message error-text" role="alert">{error}</p>}
        {message && <p className="form-message success-text" role="status">{message}</p>}
      </div>
    </section>
  );
}
