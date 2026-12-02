create table public.scheduled_jobs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  quote_id uuid not null,
  scheduled_date date not null,
  scheduled_time time not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'in_progress', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, quote_id),
  foreign key (business_id, quote_id)
    references public.quotes (business_id, id)
    on delete restrict
);

create index scheduled_jobs_business_date_idx
  on public.scheduled_jobs (business_id, scheduled_date, scheduled_time)
  where status in ('scheduled', 'in_progress');

create trigger scheduled_jobs_set_updated_at
before update on public.scheduled_jobs
for each row execute function public.set_updated_at();

alter table public.scheduled_jobs enable row level security;

create policy "Owners can read their scheduled jobs"
on public.scheduled_jobs for select to authenticated
using (
  business_id = (select public.current_business_id())
  and (select public.has_active_subscription())
);

create policy "Owners can create their scheduled jobs"
on public.scheduled_jobs for insert to authenticated
with check (
  business_id = (select public.current_business_id())
  and (select public.has_active_subscription())
);

create policy "Owners can update their scheduled jobs"
on public.scheduled_jobs for update to authenticated
using (
  business_id = (select public.current_business_id())
  and (select public.has_active_subscription())
)
with check (
  business_id = (select public.current_business_id())
  and (select public.has_active_subscription())
);

revoke all on public.scheduled_jobs from public, anon, authenticated;
grant select, insert, update on public.scheduled_jobs to authenticated;

create or replace function public.validate_scheduled_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  quote_status text;
begin
  select q.status
  into quote_status
  from public.quotes q
  where q.id = new.quote_id and q.business_id = new.business_id;

  if not found or quote_status <> 'accepted' then
    raise exception using message = 'schedule_requires_accepted_quote', errcode = 'P0001';
  end if;

  if tg_op = 'UPDATE' then
    if new.business_id <> old.business_id or new.quote_id <> old.quote_id then
      raise exception using message = 'scheduled_job_identity_locked', errcode = 'P0001';
    end if;
    if old.status = 'completed' and (
      new.status <> 'completed'
      or new.scheduled_date <> old.scheduled_date
      or new.scheduled_time <> old.scheduled_time
    ) then
      raise exception using message = 'scheduled_job_completed', errcode = 'P0001';
    end if;
    if old.status = 'cancelled' and new.status not in ('cancelled', 'scheduled') then
      raise exception using message = 'scheduled_job_transition_invalid', errcode = 'P0001';
    end if;
    if old.status = 'in_progress' and (
      new.status = 'scheduled'
      or new.scheduled_date <> old.scheduled_date
      or new.scheduled_time <> old.scheduled_time
    ) then
      raise exception using message = 'scheduled_job_transition_invalid', errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

create trigger scheduled_jobs_validate
before insert or update on public.scheduled_jobs
for each row execute function public.validate_scheduled_job();

create or replace function public.protect_scheduled_quote()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.scheduled_jobs j
    where j.business_id = old.business_id and j.quote_id = old.id
  ) then
    raise exception using message = 'scheduled_quote_locked', errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger quotes_protect_scheduled_quote
before update on public.quotes
for each row execute function public.protect_scheduled_quote();

revoke all on function public.validate_scheduled_job()
  from public, anon, authenticated;
revoke all on function public.protect_scheduled_quote()
  from public, anon, authenticated;

comment on table public.scheduled_jobs is
  'One tenant-protected scheduled visit per accepted quote, with local business date and time.';
