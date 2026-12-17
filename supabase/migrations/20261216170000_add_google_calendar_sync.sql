-- Calendar credentials and provider URLs are server-only. Browser roles never
-- receive direct access; application routes must authorize each business.
-- Google Calendar sync has independent credentials, persistence and work leases.
create unique index if not exists scheduled_jobs_business_id_id_idx
  on public.scheduled_jobs (business_id, id);

create table public.google_calendar_connections (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  credential_ciphertext text not null,
  calendar_id text not null,
  calendar_name text not null default '',
  sync_status text not null default 'pending'
    check (sync_status in ('pending', 'connected', 'error')),
  last_synced_at timestamptz,
  last_error_code text,
  next_attempt_at timestamptz not null default now(),
  scan_after_job_id uuid,
  failure_count integer not null default 0 check (failure_count >= 0),
  lease_token uuid,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((lease_token is null) = (lease_until is null))
);

create table public.google_calendar_events (
  business_id uuid not null references public.google_calendar_connections(business_id) on delete cascade,
  scheduled_job_id uuid not null,
  event_id text not null,
  event_etag text,
  last_synced_date date,
  last_synced_time time,
  sync_status text not null default 'pending'
    check (sync_status in ('pending', 'creating', 'synced', 'review_deleted', 'review_conflict', 'review_locked', 'review_unsupported', 'error')),
  last_error_code text,
  updated_at timestamptz not null default now(),
  primary key (business_id, scheduled_job_id),
  foreign key (business_id, scheduled_job_id)
    references public.scheduled_jobs (business_id, id) on delete cascade,
  unique (business_id, event_id),
  check ((last_synced_date is null) = (last_synced_time is null)),
  check (event_etag is null or event_id is not null),
  check (sync_status <> 'creating' or last_synced_date is not null),
  check (sync_status <> 'synced' or (last_synced_date is not null and event_etag is not null))
);

create trigger google_calendar_connections_set_updated_at
before update on public.google_calendar_connections
for each row execute function public.set_updated_at();

create trigger google_calendar_events_set_updated_at
before update on public.google_calendar_events
for each row execute function public.set_updated_at();

alter table public.google_calendar_connections enable row level security;
alter table public.google_calendar_events enable row level security;

revoke all on public.google_calendar_connections from public, anon, authenticated;
revoke all on public.google_calendar_events from public, anon, authenticated;
grant select, insert, update, delete on public.google_calendar_connections to service_role;
grant select, insert, update, delete on public.google_calendar_events to service_role;

-- These functions are callable only by the service-role worker. Each mutation
-- checks the tenant's current access and its unexpired lease again.
create or replace function public.claim_google_calendar_work(p_lease_token uuid)
returns table (business_id uuid, credential_ciphertext text, calendar_id text, scan_after_job_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_lease_token is null then
    raise exception 'A calendar lease token is required';
  end if;

  return query
  update public.google_calendar_connections c
  set lease_token = p_lease_token,
      lease_until = now() + interval '2 minutes',
      next_attempt_at = now() + interval '5 minutes'
  where c.business_id = (
    select candidate.business_id
    from public.google_calendar_connections candidate
    join public.businesses b on b.id = candidate.business_id
    where candidate.sync_status in ('connected', 'error')
      and candidate.next_attempt_at <= now()
      and (candidate.lease_until is null or candidate.lease_until <= now())
      and not b.is_suspended
      and (
        exists (select 1 from public.subscriptions s
                where s.business_id = b.id and s.status in ('active', 'trialing'))
        or exists (select 1 from public.platform_owner o
                   where o.singleton and o.user_id = b.owner_id)
      )
    order by candidate.next_attempt_at, candidate.business_id
    for update of candidate skip locked
    limit 1
  )
  returning c.business_id, c.credential_ciphertext, c.calendar_id, c.scan_after_job_id;
end;
$$;

create or replace function public.finish_google_calendar_work(
  p_business_id uuid, p_lease_token uuid, p_error_code text default null, p_more boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed integer;
begin
  if p_error_code is not null and p_error_code not in (
    'provider_unavailable', 'credentials_invalid', 'configuration_error', 'internal_error'
  ) then
    raise exception 'Invalid calendar error code';
  end if;

  update public.google_calendar_connections c
  set lease_token = null,
      lease_until = null,
      sync_status = case when p_error_code is null then 'connected' else 'error' end,
      last_error_code = p_error_code,
      failure_count = case when p_error_code is null then 0 else least(c.failure_count + 1, 1000) end,
      last_synced_at = case when p_error_code is null and not p_more then now() else c.last_synced_at end,
      scan_after_job_id = case when p_error_code is null and not p_more then null else c.scan_after_job_id end,
      next_attempt_at = now() + case when p_error_code is null and p_more then interval '10 seconds'
        when p_error_code is null then interval '5 minutes'
        else make_interval(mins => least(60, 5 * (1 << least(c.failure_count, 4)))) end
  where c.business_id = p_business_id
    and c.lease_token = p_lease_token and c.lease_until > now();
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

create or replace function public.advance_google_calendar_work(
  p_business_id uuid, p_lease_token uuid, p_job_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed integer;
begin
  update public.google_calendar_connections c
  set scan_after_job_id = p_job_id
  where c.business_id = p_business_id and c.lease_token = p_lease_token and c.lease_until > now()
    and (c.scan_after_job_id is null or c.scan_after_job_id < p_job_id)
    and exists (select 1 from public.scheduled_jobs j
                where j.business_id = c.business_id and j.id = p_job_id);
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

create or replace function public.fetch_google_calendar_work(
  p_business_id uuid, p_lease_token uuid, p_after uuid default null
)
returns table (
  id uuid, quote_id uuid, scheduled_date date, scheduled_time time, status text,
  updated_at timestamptz, quote_number text, description text, client_name text,
  link_status text, last_synced_date date, last_synced_time time
)
language sql
security definer
set search_path = ''
as $$
  select j.id, j.quote_id, j.scheduled_date, j.scheduled_time, j.status,
         j.updated_at, q.quote_number, q.description,
         coalesce(cl.name, 'No client linked'), e.sync_status, e.last_synced_date, e.last_synced_time
  from public.google_calendar_connections c
  join public.businesses b on b.id = c.business_id
  join public.scheduled_jobs j on j.business_id = c.business_id
  join public.quotes q on q.business_id = j.business_id and q.id = j.quote_id
  left join public.clients cl on cl.business_id = q.business_id and cl.id = q.client_id
  left join public.google_calendar_events e on e.business_id = j.business_id and e.scheduled_job_id = j.id
  where c.business_id = p_business_id and c.lease_token = p_lease_token and c.lease_until > now()
    and c.scan_after_job_id is not distinct from p_after
    and (p_after is null or j.id > p_after)
    and (j.status = 'scheduled' or e.scheduled_job_id is not null)
    and not b.is_suspended
    and (
      exists (select 1 from public.subscriptions s
              where s.business_id = b.id and s.status in ('active', 'trialing'))
      or exists (select 1 from public.platform_owner o
                 where o.singleton and o.user_id = b.owner_id)
    )
  order by j.id
  limit 21;
$$;

create or replace function public.google_calendar_lease_is_eligible(
  p_business_id uuid, p_lease_token uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.google_calendar_connections c
    join public.businesses b on b.id = c.business_id
    where c.business_id = p_business_id and c.lease_token = p_lease_token and c.lease_until > now()
      and not b.is_suspended
      and (
        exists (select 1 from public.subscriptions s
                where s.business_id = b.id and s.status in ('active', 'trialing'))
        or exists (select 1 from public.platform_owner o
                   where o.singleton and o.user_id = b.owner_id)
      )
  );
$$;

create or replace function public.apply_google_visit_operation(
  p_business_id uuid,
  p_job_id uuid,
  p_lease_token uuid,
  p_expected_updated_at timestamptz,
  p_expected_link_status text,
  p_operation text,
  p_date date default null,
  p_time time default null,
  p_etag text default null,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  connection public.google_calendar_connections%rowtype;
  job public.scheduled_jobs%rowtype;
  link public.google_calendar_events%rowtype;
  review_status text;
begin
  select c.* into connection
  from public.google_calendar_connections c
  join public.businesses b on b.id = c.business_id
  where c.business_id = p_business_id
    and c.lease_token = p_lease_token and c.lease_until > now()
    and not b.is_suspended
    and (
      exists (select 1 from public.subscriptions s
              where s.business_id = b.id and s.status in ('active', 'trialing'))
      or exists (select 1 from public.platform_owner o
                 where o.singleton and o.user_id = b.owner_id)
    )
  for update of c;
  if not found then return false; end if;

  select j.* into job from public.scheduled_jobs j
  where j.business_id = p_business_id and j.id = p_job_id
    and j.updated_at = p_expected_updated_at
  for update;
  if not found then return false; end if;

  select e.* into link from public.google_calendar_events e
  where e.business_id = p_business_id and e.scheduled_job_id = p_job_id
    and e.sync_status = p_expected_link_status
  for update;
  if not found then return false; end if;

  if p_operation = 'stage' then
    if job.status <> 'scheduled' or link.sync_status <> 'pending'
       or p_date is distinct from job.scheduled_date or p_time is distinct from job.scheduled_time then
      return false;
    end if;
    update public.google_calendar_events
    set sync_status = 'creating', last_synced_date = p_date, last_synced_time = p_time,
        last_error_code = null
    where business_id = p_business_id and scheduled_job_id = p_job_id;
  elsif p_operation = 'save' then
    if job.status <> 'scheduled' or link.sync_status not in ('creating', 'synced')
       or p_date is distinct from job.scheduled_date or p_time is distinct from job.scheduled_time
       or (link.sync_status = 'creating' and
           (p_date is distinct from link.last_synced_date or p_time is distinct from link.last_synced_time))
       or p_etag is null or p_etag = '' then
      return false;
    end if;
    update public.google_calendar_events
    set sync_status = 'synced', last_synced_date = p_date, last_synced_time = p_time,
        event_etag = p_etag, last_error_code = null
    where business_id = p_business_id and scheduled_job_id = p_job_id;
  elsif p_operation = 'update' then
    if job.status <> 'scheduled' or link.sync_status <> 'synced'
       or p_date is null or p_time is null or p_etag is null or p_etag = '' then
      return false;
    end if;
    update public.scheduled_jobs
    set scheduled_date = p_date, scheduled_time = p_time
    where business_id = p_business_id and id = p_job_id;
    update public.google_calendar_events
    set last_synced_date = p_date, last_synced_time = p_time,
        event_etag = p_etag, last_error_code = null
    where business_id = p_business_id and scheduled_job_id = p_job_id;
  elsif p_operation = 'review' then
    if p_reason is null or p_reason !~ '^[a-z-]{1,80}$' then
      raise exception 'Invalid calendar review reason';
    end if;
    review_status := case p_reason
      when 'deleted-event' then 'review_deleted'
      when 'review-locked-visit' then 'review_locked'
      when 'review-conflict' then 'review_conflict'
      else 'review_unsupported'
    end;
    update public.google_calendar_events
    set sync_status = review_status, last_error_code = p_reason
    where business_id = p_business_id and scheduled_job_id = p_job_id;
  else
    raise exception 'Invalid calendar operation';
  end if;
  return true;
end;
$$;

create or replace function public.ensure_google_visit_link(
  p_business_id uuid, p_job_id uuid, p_lease_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  added integer;
begin
  insert into public.google_calendar_events (business_id, scheduled_job_id, event_id)
  select c.business_id, j.id, replace(j.id::text, '-', '')
  from public.google_calendar_connections c
  join public.businesses b on b.id = c.business_id
  join public.scheduled_jobs j on j.business_id = c.business_id and j.id = p_job_id
  where c.business_id = p_business_id and c.lease_token = p_lease_token and c.lease_until > now()
    and not b.is_suspended and j.status = 'scheduled'
    and (
      exists (select 1 from public.subscriptions s
              where s.business_id = b.id and s.status in ('active', 'trialing'))
      or exists (select 1 from public.platform_owner o
                 where o.singleton and o.user_id = b.owner_id)
    )
  on conflict (business_id, scheduled_job_id) do nothing;
  get diagnostics added = row_count;
  return added = 1;
end;
$$;

revoke all on function public.claim_google_calendar_work(uuid) from public, anon, authenticated;
revoke all on function public.finish_google_calendar_work(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.advance_google_calendar_work(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.fetch_google_calendar_work(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.google_calendar_lease_is_eligible(uuid, uuid) from public, anon, authenticated;
revoke all on function public.apply_google_visit_operation(uuid, uuid, uuid, timestamptz, text, text, date, time, text, text)
  from public, anon, authenticated;
revoke all on function public.ensure_google_visit_link(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_google_calendar_work(uuid) to service_role;
grant execute on function public.finish_google_calendar_work(uuid, uuid, text, boolean) to service_role;
grant execute on function public.advance_google_calendar_work(uuid, uuid, uuid) to service_role;
grant execute on function public.fetch_google_calendar_work(uuid, uuid, uuid) to service_role;
grant execute on function public.google_calendar_lease_is_eligible(uuid, uuid) to service_role;
grant execute on function public.apply_google_visit_operation(uuid, uuid, uuid, timestamptz, text, text, date, time, text, text)
  to service_role;
grant execute on function public.ensure_google_visit_link(uuid, uuid, uuid) to service_role;
