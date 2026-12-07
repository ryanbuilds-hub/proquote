"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { recordCustomerReminderSent } from "@/app/actions";
import type { ActionResult } from "@/app/actions";
import type { CustomerReminderType } from "@/lib/customer-reminders";

export type CustomerReminderHistoryEntry = {
  id: string;
  reminder_type: CustomerReminderType;
  created_at: string;
};

const reminderLabels: Record<CustomerReminderType, string> = {
  quote_acceptance: "Quote follow-up",
  invoice_due: "Payment due",
  invoice_overdue: "Overdue payment",
};

export function CustomerReminderActions({
  targetId,
  reminderType,
  whatsappUrl,
}: {
  targetId: string;
  reminderType: CustomerReminderType;
  whatsappUrl: string;
}) {
  const router = useRouter();
  const [whatsappOpened, setWhatsappOpened] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function recordSent() {
    setResult(null);
    startTransition(async () => {
      const response = await recordCustomerReminderSent(reminderType, targetId);
      setResult(response);
      if (response.ok) router.refresh();
    });
  }

  return (
    <div className="customer-reminder-actions">
      <a
        className="button button-secondary"
        href={whatsappUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => {
          setWhatsappOpened(true);
          setResult(null);
        }}
      >
        Open WhatsApp reminder
        <span aria-hidden="true">↗</span>
      </a>
      {whatsappOpened && (
        <button
          className="button button-primary"
          type="button"
          onClick={recordSent}
          disabled={pending}
        >
          {pending ? "Recording…" : "I sent this reminder"}
        </button>
      )}
      {result?.ok === false && <p className="form-message error-text" role="alert">{result.error}</p>}
      {result?.ok === true && <p className="form-message success-text" role="status">{result.message}</p>}
    </div>
  );
}

export function CustomerReminderHistory({
  events,
}: {
  events: CustomerReminderHistoryEntry[];
}) {
  return (
    <section className="panel customer-reminder-history" aria-labelledby="customer-reminder-history-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Provider activity</p>
          <h2 id="customer-reminder-history-title">Reminder history</h2>
        </div>
      </div>
      {events.length === 0 ? (
        <p className="empty-inline">No customer reminders have been recorded.</p>
      ) : (
        <ol className="customer-reminder-history-list">
          {events.map((event) => (
            <li key={event.id}>
              <span>{reminderLabels[event.reminder_type]} · marked sent</span>
              <time dateTime={event.created_at}>
                {new Date(event.created_at).toLocaleString("en-IE", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
