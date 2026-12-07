create or replace function public.has_active_subscription()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.businesses b
    join public.subscriptions s on s.business_id = b.id
    where b.owner_id = (select auth.uid())
      and not b.is_suspended
      and s.status in ('active', 'trialing')
  ) or (
    (select public.is_platform_admin())
    and exists (
      select 1
      from public.businesses b
      where b.owner_id = (select auth.uid())
        and not b.is_suspended
    )
  );
$$;

comment on function public.has_active_subscription() is
  'RLS gate for paid business data; active/trialing subscriptions grant customer access, and the designated platform owner gets access only to their own non-suspended workspace.';
