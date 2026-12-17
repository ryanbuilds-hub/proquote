"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { connectIcloudCalendar, disconnectIcloudCalendar, discoverIcloudCalendar } from "@/app/icloud-actions";

type Connection = {
  calendarName: string;
  lastSyncedAt: string | null;
  errorCode: string | null;
};

export function IcloudCalendarSettings({
  available,
  hasAccess,
  connection,
}: {
  available: boolean;
  hasAccess: boolean;
  connection: Connection | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [calendars, setCalendars] = useState<{ url: string; name: string }[]>([]);
  const [selected, setSelected] = useState("");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  function discover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    event.currentTarget.reset();
    setError("");
    setMessage("");
    startTransition(async () => {
      const result = await discoverIcloudCalendar(formData);
      if (!result.ok) setError(result.error);
      else {
        setCalendars(result.calendars);
        setSelected(result.calendars[0]?.url ?? "");
      }
    });
  }

  function connect() {
    setError("");
    startTransition(async () => {
      const result = await connectIcloudCalendar(selected);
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
      const result = await disconnectIcloudCalendar();
      if (!result.ok) setError(result.error);
      else {
        setConfirmDisconnect(false);
        setMessage(result.message);
        router.refresh();
      }
    });
  }

  return (
    <section className="settings-section" aria-labelledby="icloud-calendar-heading">
      <header className="page-heading">
        <div className="calendar-action-row">
          <h2 id="icloud-calendar-heading">iCloud Calendar</h2>
          <p className="muted">Keep ProQuote visits and one iCloud calendar in step.</p>
        </div>
      </header>
      <div className="panel form-stack">
        {!available && !connection && (
          <>
            <p>iCloud sync is not available yet. Calendar export is still available from your schedule.</p>
            {confirmDisconnect ? (
              <div className="form-stack">
                <p>This removes any saved credentials and sync links, but leaves events in iCloud.</p>
                <div>
                  <button type="button" className="button button-secondary" disabled={pending} onClick={disconnect}>
                    {pending ? "Removing…" : "Confirm removal"}
                  </button>
                  <button type="button" className="button button-secondary" disabled={pending} onClick={() => setConfirmDisconnect(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="button button-secondary" onClick={() => setConfirmDisconnect(true)}>
                Remove any saved connection
              </button>
            )}
          </>
        )}
        {connection ? (
          <>
            <p><strong>Connected:</strong> {connection.calendarName || "iCloud calendar"}</p>
            <p className="field-hint">
              {connection.lastSyncedAt
                ? `Last completed sync: ${new Intl.DateTimeFormat("en-IE", {
                    dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Dublin",
                  }).format(new Date(connection.lastSyncedAt))} Irish time.`
                : "Waiting for the first background sync."}
            </p>
            {connection.errorCode && (
              <p className="error-text" role="alert">
                {connection.errorCode === "credentials_invalid"
                  ? "Apple rejected the credentials. Disconnect and reconnect using a new app-specific password."
                  : connection.errorCode === "configuration_error"
                    ? "The calendar connection needs administrator attention."
                    : "Sync needs attention. It will retry automatically."}
              </p>
            )}
            {confirmDisconnect ? (
              <div className="form-stack">
                <p>Disconnecting removes the saved credentials and sync links, but leaves calendar events in iCloud.</p>
                <div className="calendar-action-row">
                  <button type="button" className="button button-secondary" disabled={pending} onClick={disconnect}>
                    {pending ? "Disconnecting…" : "Confirm disconnect"}
                  </button>
                  <button type="button" className="button button-secondary" disabled={pending} onClick={() => setConfirmDisconnect(false)}>
                    Keep connected
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="button button-secondary" onClick={() => setConfirmDisconnect(true)}>
                Disconnect calendar
              </button>
            )}
          </>
        ) : available && hasAccess ? (
          calendars.length ? (
            <div className="form-stack">
              <label>
                Choose the iCloud calendar for ProQuote visits
                <select value={selected} onChange={(event) => setSelected(event.target.value)}>
                  {calendars.map((calendar) => <option key={calendar.url} value={calendar.url}>{calendar.name}</option>)}
                </select>
              </label>
              <div className="calendar-action-row">
                <button type="button" className="button button-primary" disabled={pending || !selected} onClick={connect}>
                  {pending ? "Connecting…" : "Connect selected calendar"}
                </button>
                <button type="button" className="button button-secondary" disabled={pending} onClick={() => setCalendars([])}>
                  Start again
                </button>
              </div>
            </div>
          ) : (
            <form className="form-stack" onSubmit={discover}>
              <p>
                Only visits created in ProQuote sync. Their date and start time can change in either place;
                other event details stay in iCloud. Unrelated events stay untouched, and deleted or
                conflicting visits are flagged for review.
              </p>
              <p className="field-hint">
                Use an Apple app-specific password, not your Apple Account password. It may grant access
                beyond the calendar you select.{" "}
                <a href="https://support.apple.com/en-ie/102654" target="_blank" rel="noreferrer">Create or revoke one with Apple</a>.
              </p>
              <label>Apple Account email<input type="email" name="username" required maxLength={254} autoComplete="username" /></label>
              <label>App-specific password<input type="password" name="password" required maxLength={256} autoComplete="off" /></label>
              <button className="button button-primary" disabled={pending}>
                {pending ? "Finding calendars…" : "Find my calendars"}
              </button>
            </form>
          )
        ) : available && !hasAccess ? (
          <p>An active subscription is required to connect a calendar.</p>
        ) : null}
        {error && <p className="form-message error-text" role="alert">{error}</p>}
        {message && <p className="form-message success-text" role="status">{message}</p>}
      </div>
    </section>
  );
}
