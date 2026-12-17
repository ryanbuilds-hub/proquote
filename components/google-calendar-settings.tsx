"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  connectGoogleCalendar, disconnectGoogleCalendar, findGoogleCalendars, startGoogleCalendar,
} from "@/app/google-calendar-actions";

type Connection = { calendarName: string; lastSyncedAt: string | null; errorCode: string | null };

export function GoogleCalendarSettings({
  available, hasAccess, connection, setupStatus,
}: {
  available: boolean;
  hasAccess: boolean;
  connection: Connection | null;
  setupStatus?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [calendars, setCalendars] = useState<{ id: string; name: string }[]>([]);
  const [selected, setSelected] = useState("");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState(setupStatus === "error" ? "Google authorization was not completed. Try connecting again." : "");
  const [message, setMessage] = useState("");

  function start() {
    setError("");
    startTransition(async () => {
      const result = await startGoogleCalendar();
      if (!result.ok) setError(result.error);
    });
  }
  function find() {
    setError("");
    startTransition(async () => {
      const result = await findGoogleCalendars();
      if (!result.ok) setError(result.error);
      else {
        setCalendars(result.calendars);
        setSelected(result.calendars[0]?.id ?? "");
      }
    });
  }
  function connect() {
    setError("");
    startTransition(async () => {
      const result = await connectGoogleCalendar(selected);
      if (!result.ok) setError(result.error);
      else {
        setCalendars([]);
        setMessage(result.message);
        router.refresh();
      }
    });
  }
  function disconnect() {
    setError("");
    startTransition(async () => {
      const result = await disconnectGoogleCalendar();
      if (!result.ok) setError(result.error);
      else {
        setConfirmDisconnect(false);
        setMessage(result.message);
        router.refresh();
      }
    });
  }

  return (
    <section className="settings-section" aria-labelledby="google-calendar-heading">
      <header className="page-heading"><div className="calendar-action-row">
        <h2 id="google-calendar-heading">Google Calendar</h2>
        <p className="muted">Keep your ProQuote visits and a Google calendar in step.</p>
      </div></header>
      <div className="panel form-stack">
        {!available ? <>
          <p>Google Calendar sync is not available yet. Calendar export is still available from your schedule.</p>
          {confirmDisconnect ? <div className="form-stack">
            <p>This removes any saved credentials and sync links, but leaves Google Calendar events.</p>
            <div className="calendar-action-row">
              <button type="button" className="button button-secondary" disabled={pending} onClick={disconnect}>
                {pending ? "Removing…" : "Confirm removal"}
              </button>
              <button type="button" className="button button-secondary" disabled={pending} onClick={() => setConfirmDisconnect(false)}>Cancel</button>
            </div>
          </div> : <button type="button" className="button button-secondary" onClick={() => setConfirmDisconnect(true)}>Remove any saved connection</button>}
        </>
          : connection ? <>
            <p><strong>Connected:</strong> {connection.calendarName || "Google calendar"}</p>
            <p className="field-hint">{connection.lastSyncedAt
              ? `Last completed sync: ${new Intl.DateTimeFormat("en-IE", {
                  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Dublin",
                }).format(new Date(connection.lastSyncedAt))} Irish time.`
              : "Waiting for the first background sync."}</p>
            {connection.errorCode && <p className="error-text" role="alert">
              Sync needs attention. Check the connection or try again later.
            </p>}
            {confirmDisconnect ? <div className="form-stack">
              <p>This removes saved credentials and sync links, but leaves Google Calendar events. You can also remove ProQuote access in your Google Account.</p>
              <div className="calendar-action-row">
                <button type="button" className="button button-secondary" disabled={pending} onClick={disconnect}>
                  {pending ? "Disconnecting…" : "Confirm disconnect"}
                </button>
                <button type="button" className="button button-secondary" disabled={pending} onClick={() => setConfirmDisconnect(false)}>Keep connected</button>
              </div>
            </div> : <button type="button" className="button button-secondary" onClick={() => setConfirmDisconnect(true)}>Disconnect calendar</button>}
          </> : !hasAccess ? <p>An active subscription is required to connect a calendar.</p>
            : calendars.length ? <div className="form-stack">
              <label>Choose the Google calendar for ProQuote visits
                <select value={selected} onChange={(event) => setSelected(event.target.value)}>
                  {calendars.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <button type="button" className="button button-primary" disabled={pending || !selected} onClick={connect}>
                {pending ? "Connecting…" : "Connect selected calendar"}
              </button>
              <button type="button" className="button button-secondary" disabled={pending} onClick={start}>
                Start Google connection again
              </button>
            </div> : <>
              <p>Only ProQuote visits sync. Dates and start times can change in either place; other event details stay in Google Calendar. Deletions and conflicts are flagged for review.</p>
              <p className="field-hint">Google will ask for permission to list your calendars and manage events on calendars you own. ProQuote only changes linked visits in the calendar you select.</p>
              {setupStatus === "select" && <button type="button" className="button button-primary" disabled={pending} onClick={find}>
                {pending ? "Finding calendars…" : "Choose a calendar"}
              </button>}
              <button type="button" className={`button ${setupStatus === "select" ? "button-secondary" : "button-primary"}`} disabled={pending} onClick={start}>
                {pending ? "Connecting…" : setupStatus === "select" ? "Start again" : "Connect with Google"}
              </button>
            </>}
        {error && <p className="form-message error-text" role="alert">{error}</p>}
        {message && <p className="form-message success-text" role="status">{message}</p>}
      </div>
    </section>
  );
}
