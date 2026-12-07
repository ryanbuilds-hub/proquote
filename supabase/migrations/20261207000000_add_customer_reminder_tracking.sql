alter table public.quotes
  add column if not exists sent_at timestamptz;

update public.quotes
set sent_at = updated_at
where status = 'sent' and sent_at is null;

create or replace function public.track_quote_sent_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.sent_at := case when new.status = 'sent' then now() else null end;
  elsif new.status = 'sent' and old.status is distinct from 'sent' then
    new.sent_at := now();
  else
    new.sent_at := old.sent_at;
  end if;
  return new;
end;
$$;

drop trigger if exists quotes_track_sent_at on public.quotes;
create trigger quotes_track_sent_at
before insert or update on public.quotes
for each row execute function public.track_quote_sent_at();

comment on column public.quotes.sent_at is
  'Timestamp for the current sent cycle, maintained by the database when quote status changes to sent.';

create unique index if not exists customer_reminder_quotes_business_id_id_idx
  on public.quotes (business_id, id);

create table if not exists public.customer_reminder_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_id uuid,
  quote_id uuid,
  invoice_id uuid,
  quote_sent_at timestamptz,
  reminder_type text not null check (
    reminder_type in ('quote_acceptance', 'invoice_due', 'invoice_overdue')
  ),
  recorded_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (
    (
      reminder_type = 'quote_acceptance'
      and quote_id is not null
      and invoice_id is null
      and quote_sent_at is not null
    )
    or (
      reminder_type in ('invoice_due', 'invoice_overdue')
      and quote_id is null
      and invoice_id is not null
      and quote_sent_at is null
    )
  ),
  foreign key (business_id, client_id)
    references public.clients (business_id, id)
    on delete set null (client_id),
  foreign key (business_id, quote_id)
    references public.quotes (business_id, id)
    on delete cascade,
  foreign key (business_id, invoice_id)
    references public.invoices (business_id, id)
    on delete cascade
);

create index if not exists customer_reminder_events_business_created_idx
  on public.customer_reminder_events (business_id, created_at desc);
create unique index if not exists customer_reminder_quote_cycle_idx
  on public.customer_reminder_events (business_id, quote_id, quote_sent_at)
  where reminder_type = 'quote_acceptance';
create unique index if not exists customer_reminder_invoice_due_idx
  on public.customer_reminder_events (business_id, invoice_id)
  where reminder_type = 'invoice_due';
create unique index if not exists customer_reminder_invoice_overdue_idx
  on public.customer_reminder_events (business_id, invoice_id)
  where reminder_type = 'invoice_overdue';

alter table public.customer_reminder_events enable row level security;
revoke all on public.customer_reminder_events from public, anon, authenticated;
grant select, insert on public.customer_reminder_events to authenticated;

drop policy if exists "Owners can read their customer reminder history"
  on public.customer_reminder_events;
create policy "Owners can read their customer reminder history"
on public.customer_reminder_events for select to authenticated
using (
  business_id = (select public.current_business_id())
  and (select public.has_active_subscription())
);

drop policy if exists "Owners can record their customer reminders"
  on public.customer_reminder_events;
create policy "Owners can record their customer reminders"
on public.customer_reminder_events for insert to authenticated
with check (
  business_id = (select public.current_business_id())
  and recorded_by = (select auth.uid())
  and (select public.has_active_subscription())
);

comment on table public.customer_reminder_events is
  'Append-only, business-private record of WhatsApp reminders the provider confirms sending.';
