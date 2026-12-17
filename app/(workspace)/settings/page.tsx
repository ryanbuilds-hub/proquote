import { BusinessSettings } from "@/components/business-settings";
import { PasswordSettings } from "@/components/password-settings";
import { IcloudCalendarSettings } from "@/components/icloud-calendar-settings";
import { GoogleCalendarSettings } from "@/components/google-calendar-settings";
import { googleCalendarConfig } from "@/lib/google-calendar-oauth";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWorkspace } from "@/lib/workspace";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ google_calendar?: string }> }) {
  const { business, supabase, user, hasWorkspaceAccess } = await requireWorkspace();
  const { google_calendar: googleStatus } = await searchParams;
  const calendarAvailable = process.env.ICLOUD_SYNC_ENABLED === "true";
  const googleAvailable = googleCalendarConfig() !== null;
  const calendarConnection = calendarAvailable
    ? await createAdminClient().from("icloud_calendar_connections")
        .select("calendar_name,last_synced_at,last_error_code").eq("business_id", business.id).maybeSingle()
    : null;
  if (calendarConnection?.error) throw new Error("Could not load calendar connection.");
  const googleConnection = googleAvailable
    ? await createAdminClient().from("google_calendar_connections")
        .select("calendar_name,last_synced_at,last_error_code").eq("business_id", business.id).maybeSingle()
    : null;
  if (googleConnection?.error) throw new Error("Could not load Google Calendar connection.");
  const logoUrl = business.logo_path
    ? supabase.storage.from("business-logos").getPublicUrl(business.logo_path).data.publicUrl
    : null;
  return (
    <div className="page-content narrow-content">
      <header className="page-heading">
        <div>
          <p className="eyebrow">Workspace settings</p>
          <h1>Business details</h1>
          <p className="muted">Your business details appear on quotes you share, and your logo appears on printable quotes and PDFs.</p>
        </div>
      </header>
      <BusinessSettings business={business} logoUrl={logoUrl} />
      <IcloudCalendarSettings
        available={calendarAvailable}
        hasAccess={hasWorkspaceAccess}
        connection={calendarConnection?.data ? {
          calendarName: calendarConnection.data.calendar_name,
          lastSyncedAt: calendarConnection.data.last_synced_at,
          errorCode: calendarConnection.data.last_error_code,
        } : null}
      />
      <GoogleCalendarSettings
        available={googleAvailable}
        hasAccess={hasWorkspaceAccess}
        setupStatus={googleStatus}
        connection={googleConnection?.data ? {
          calendarName: googleConnection.data.calendar_name,
          lastSyncedAt: googleConnection.data.last_synced_at,
          errorCode: googleConnection.data.last_error_code,
        } : null}
      />
      <section className="settings-section">
        <header className="page-heading">
          <div>
            <p className="eyebrow">Account security</p>
            <h2>Change password</h2>
            <p className="muted">Confirm your current password before choosing a new one.</p>
          </div>
        </header>
        <PasswordSettings email={user.email ?? ""} />
      </section>
    </div>
  );
}
