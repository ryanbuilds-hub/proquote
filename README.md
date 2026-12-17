# ProQuote

ProQuote is a subscription-ready MVP for tradespeople. Each authenticated account owns a private business workspace with a guided dashboard, a client directory, business details, and saved quotes. Quote pricing preserves the supplied calculator's labour, call-out, materials markup, Irish VAT choices, euro formatting, copy, and WhatsApp sharing behavior.

The app uses Next.js, Supabase Auth/Postgres with row-level security (RLS), and Stripe Checkout/Customer Portal. Billing is **not live until you configure your own Supabase and Stripe projects**. This repository does not deploy the app or create those external accounts.

Saved quotes can be printed or saved as PDF from the quote details page; the printable layout includes the business, client, and itemized quote details.

For sent quotes, set an optional follow-up date from the quote details page. Quotes without a chosen date become eligible for a response reminder three Dublin calendar days after sending. Unpaid sent invoices become eligible for a reminder on the due date and another once they are seven days overdue. The workspace dashboard and each quote or invoice detail page show due reminders and provider-visible history. WhatsApp messages open as prefilled drafts for the provider to send manually; ProQuote does not send messages automatically.

Accepted quotes can be converted once into invoice drafts. Conversion snapshots the accepted quote and business/client details, lets the business set a due date and required deposit, and supports marking the invoice as sent and recording manual partial/deposit payments. Invoice balances and overdue status are derived from the payment history. ProQuote does not collect customer invoice payments online in this version.

Accepted quotes can also have one scheduled visit. The mobile-friendly agenda groups open visits by day and lets the business reschedule, start, complete, or cancel a visit. Visit dates and times are stored as local business values; ProQuote does not send visit reminders. The schedule can be exported as a one-hour-per-visit `.ics` snapshot for importing into a calendar. It includes client and quote details, uses local times, and should be downloaded again after schedule changes. Scheduling is separate from invoices and keeps tenant access protected by RLS.

## Local setup

Requirements: Node.js 20+ and npm.

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local` and fill in your Supabase project URL and anon key.
3. Apply the required SQL files in `supabase/migrations/` to your Supabase project in filename order. This includes the initial schema and later updates such as the Completed quote status, business quote logos, quote follow-up reminders, quote-to-invoice workflow, job scheduling, and WhatsApp reminder tracking. The iCloud migration is an **unverified preview draft**: do not apply it to production. Vercel deployments do not apply Supabase migrations. You can use the Supabase SQL Editor or initialize/link the Supabase CLI (`supabase init`, `supabase link`, then `supabase db push`); check the target and pending migrations before pushing.
4. In Supabase Auth, configure the site URL and redirect URL to include `http://localhost:3000/auth/callback`. Choose whether to require email confirmation.
5. Run `npm run dev`, create a test account, and confirm that a business account is created automatically.

The migrations create the business, client, quote, and Stripe subscription tables; signup trigger; RLS policies; paid-access helper; platform-owner controls; and the public business-logo bucket. Business logos are limited to PNG, JPG, or WebP files up to 2 MB, and only the owning business can upload or remove its files. The logo is included in printable quote PDFs.

## Stripe setup

1. In Stripe, create a recurring monthly Price and put its `price_...` identifier in `STRIPE_MONTHLY_PRICE_ID`. The price amount and currency are controlled by Stripe, not hardcoded in the app.
2. Add `STRIPE_SECRET_KEY` from the Stripe test-mode dashboard and set `NEXT_PUBLIC_APP_URL` to `http://localhost:3000` locally.
3. Register a webhook endpoint at `/api/stripe/webhook` for `customer.subscription.created`, `customer.subscription.updated`, and `customer.subscription.deleted`. Put the signing secret in `STRIPE_WEBHOOK_SECRET`.
4. Set `SUPABASE_SERVICE_ROLE_KEY` for the server-side webhook handler only. Never expose it in a `NEXT_PUBLIC_` variable or browser code.
5. Enable Stripe's Customer Portal so customers can manage or cancel their plan. For local webhook testing, forward Stripe CLI events to `http://localhost:3000/api/stripe/webhook`.

Checkout uses Stripe-hosted payment collection. Only webhook-signature-verified subscription records in `active` or `trialing` status unlock clients and quotes. `past_due`, canceled, incomplete, and other statuses remain gated. Webhook state is stored by server-side code; normal user sessions cannot insert, update, or delete subscription rows. Configure and test the webhook before accepting payments.

## Account isolation and platform owner

- Each Supabase Auth user has one business account in this MVP. A signup trigger creates that account from the business name entered at registration.
- The authenticated user's business ID is derived server-side. RLS policies independently restrict business data by owner and subscription, with a limited owner exception for the platform owner's own workspace; client-supplied IDs do not grant access to another account.
- Clients and quotes are inaccessible through RLS until subscription status is active or trialing, except for the designated platform owner’s own non-suspended workspace. Canceling or losing a customer subscription blocks access without deleting records.
- Owner access is granted to one specific Supabase Auth user ID in the private `platform_owner` table. After creating your own account, run the following once in the Supabase SQL Editor, replacing the example with your account email:

  ```sql
  insert into public.platform_owner (singleton, user_id)
  select true, id from auth.users
  where lower(email) = lower('you@example.com')
  on conflict (singleton) do update set user_id = excluded.user_id
  returning user_id;
  ```

  Confirm one row is returned. The single-row table is inaccessible to normal app users; RLS checks the signed-in user against this allowlist for both the owner page and owner-only account controls. The owner dashboard can view business account details and Stripe status, and suspend/restore workspace access. It does not grant cross-business access to client or quote records. Running the SQL again for a different email transfers owner access to that one account.
- The designated platform owner receives free access only to their own non-suspended workspace. This bypass does not expose customer client or quote records, and it does not change subscription requirements for customer businesses. Apply `supabase/migrations/20261207171000_allow_platform_owner_free_workspace.sql` to Supabase before deploying this change.
- The app's in-product owner controls do not change Stripe subscription status. The verified Stripe webhook is the source of truth for billing.

## Environment variables

See `.env.example` for names and harmless placeholders:

| Variable | Used by | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser/server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser/server | Supabase public anon key; RLS remains mandatory |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only | Stripe webhook and calendar worker writes; bypasses RLS |
| `ICLOUD_SYNC_ENABLED` | Server only | Calendar sync feature switch; defaults to `false` |
| `ICLOUD_CREDENTIALS_KEY` | Server only | 32-byte encryption key encoded as 64 hexadecimal characters |
| `ICLOUD_SYNC_SECRET` | Server only | Separate 32-byte hexadecimal bearer secret for the scheduler endpoint |
| `GOOGLE_CALENDAR_SYNC_ENABLED` | Server only | Google Calendar sync feature switch; defaults to `false` |
| `GOOGLE_CALENDAR_CLIENT_ID` | Server only | Google OAuth web-application client ID |
| `GOOGLE_CALENDAR_CLIENT_SECRET` | Server only | Google OAuth web-application client secret |
| `GOOGLE_CALENDAR_CREDENTIALS_KEY` | Server only | Independent 32-byte key for Google OAuth refresh-token encryption |
| `GOOGLE_CALENDAR_SYNC_SECRET` | Server only | Independent 32-byte bearer secret for the Google calendar scheduler |
| `STRIPE_SECRET_KEY` | Server only | Checkout and billing portal |
| `STRIPE_WEBHOOK_SECRET` | Server only | Verifies Stripe event signatures |
| `STRIPE_MONTHLY_PRICE_ID` | Server only | Recurring monthly Stripe Price |
| `NEXT_PUBLIC_APP_URL` | Server/config | App origin for Stripe redirects and the Google OAuth callback |

Use test-mode Stripe keys until you've verified checkout, webhook delivery, subscription cancellation, and access gating end to end. Provide production environment values through your hosting provider's secret manager, not source control.

## Calendar sync (preview only)

Google Calendar sync is in development and disabled until separately configured and verified. The UI, OAuth flow, Google Calendar API adapter, isolated worker route, and draft migration are implemented locally. The migration has not been applied to any Supabase project; no OAuth credentials or scheduler have been configured. Keep `GOOGLE_CALENDAR_SYNC_ENABLED=false` until Preview setup and real-account testing are complete.

The Google OAuth flow requests offline access for the narrow event-management and calendar-list scopes. In Google Cloud, enable the Google Calendar API, configure an OAuth consent screen and Web application client, and set its authorised redirect URI to `https://<preview-origin>/api/google-calendar/callback`. During External-app testing, Google test-user grants expire after seven days; production access may require OAuth verification. Add the client ID, secret, an independent random encryption key and scheduler secret only to the isolated Preview environment. Apply `20261216170000_add_google_calendar_sync.sql` only after confirming the complete prerequisite migrations and exact project. Do not schedule `/api/cron/google-calendar` until the migration, Google OAuth, storage and Preview-only secrets are verified. The OAuth credentials use the shared AES-GCM helper with Google-specific authenticated context and an independent key.

The iCloud connection, worker, and migration have not yet been verified against a real iCloud account or the Preview Supabase project. Keep `ICLOUD_SYNC_ENABLED=false` in production and do not schedule the endpoint there until a separate test calendar and isolated Preview environment have passed end-to-end testing. The normal `.ics` export remains available without sync.

The intended flow connects one iCloud calendar using an Apple app-specific password. That password can grant broader account access than the selected calendar. The app encrypts it with `ICLOUD_CREDENTIALS_KEY`, uses it only on the server, and removes the saved credential on disconnect; users must separately revoke the password in their Apple Account. Loss of the encryption key makes stored connections unreadable; changing it requires disconnecting and reconnecting accounts. Keep a protected backup and never reuse the scheduler secret as the encryption key.

Only ProQuote-created visits are linked. Their date and start time sync in either direction; edits to other event details remain in iCloud. The worker does not import unrelated events, cancel visits when an event is deleted, or reschedule in-progress/completed visits. Deleted events, simultaneous edits, unsupported calendar edits, and ambiguous Irish daylight-saving times are flagged for review. A scheduled visit deleted from iCloud can be explicitly recreated from the schedule review panel. Sync timing depends on the external scheduler and provider availability; five minutes is a target, not a guarantee.

For an isolated iCloud Preview test, first review the migration and confirm the exact Supabase project before applying `20261216000000_add_icloud_calendar_sync.sql`. Generate two **different** random 32-byte hexadecimal secrets locally and store them as Preview-only server environment values; never paste credentials or secrets into chat or source control. Configure `ICLOUD_SYNC_ENABLED=true` only in that isolated environment. Verify `pg_cron`, `pg_net`, Vault, HTTP timeouts, hosting limits and billing/terms before scheduling; the free Vercel Hobby cron cannot run every few minutes and Hobby is not for commercial use.

The worker accepts an authenticated `POST` at `/api/cron/icloud`; no browser needs to be open. One possible Preview schedule uses Supabase Vault entries named `proquote_icloud_worker_url` (the full Preview endpoint URL) and `proquote_icloud_worker_secret` (the same value as `ICLOUD_SYNC_SECRET`). After creating those entries securely, a database administrator can review and run:

```sql
select cron.schedule(
  'proquote-icloud-preview',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'proquote_icloud_worker_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'proquote_icloud_worker_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
```

This wakes the worker every minute to drain a backlog; a completed calendar is normally due again after five minutes. Confirm the installed `pg_net` version supports this timeout and monitor scheduled runs, HTTP responses, sync errors, backlog, and hosting costs. Confirm creation, rescheduling in both directions, deletion review, simultaneous edits, disconnect/revocation, subscription suspension, retries, and DST behavior with test accounts before considering rollout. Avoid `DEBUG=tsdav:*` when connecting calendars; discovery rejects that logging mode to avoid exposing account information.

The Google worker uses the same Supabase lease/RLS-aware work model and scheduled endpoint pattern, with its own migration, credentials, feature flag and bearer secret. It shares the one-way ownership rule: only events explicitly linked to ProQuote jobs are reconciled; unrelated calendar events are never imported or modified. If Preview has `pg_cron`, `pg_net`, and Vault configured and you have stored a distinct Google worker URL and secret in Vault, the reviewed scheduler call follows the iCloud example above with the job name `proquote-google-calendar-preview`, URL secret `proquote_google_worker_url`, and bearer secret `proquote_google_worker_secret`. Do not reuse the iCloud secret.

## Publish and add to a phone

The app can be installed from its public HTTPS address after deployment. For a Vercel deployment:

1. Import the `ryanbuilds-hub/proquote` repository into your Vercel account and deploy the branch containing the app changes.
2. Add the environment variables from `.env.example` in Vercel's project settings. Use your production Supabase values and a newly issued Stripe key; never reuse a revoked key. Keep service-role, Stripe secret, and webhook values server-only.
3. Set `NEXT_PUBLIC_APP_URL` to the Vercel HTTPS domain. In Supabase Auth, set the Site URL to that domain and add `https://<your-domain>/auth/callback` to the redirect URLs.
4. In Stripe, register `https://<your-domain>/api/stripe/webhook` for the subscription events listed above and save its signing secret in Vercel. Redeploy after changing production environment variables.

The app does not have a public URL until you complete the hosting setup. Keep Stripe in test mode until checkout, webhook delivery, and subscription access have been verified on the deployed URL.

Once deployed, sign in from your phone's browser and add it to the home screen:

- **iPhone/iPad:** open the app in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** open the app in Chrome, tap the menu, then **Install app** or **Add to Home screen**.

The web app manifest and phone icons are included. Signing in still uses your normal ProQuote account; installing the icon does not make app data public.

## Verification

```sh
npm test
npm run typecheck
npm run lint
npm run build
```
