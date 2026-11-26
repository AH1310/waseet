-- WASEET extension for the Cloudflare Worker bundle.
-- Run once in Supabase SQL Editor after the earlier core schema.

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id) on delete cascade,
  action text not null,
  resource_id uuid,
  detail text,
  created_at timestamptz not null default now()
);
alter table public.admin_audit_log enable row level security;
-- No client policies: only the server-side service role can write/read the audit log.

create or replace function public.record_site_visit(p_visit_date date, p_is_unique boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.site_daily_stats (visit_date, page_views, unique_visitors, updated_at)
  values (p_visit_date, 1, case when p_is_unique then 1 else 0 end, now())
  on conflict (visit_date) do update
    set page_views = public.site_daily_stats.page_views + 1,
        unique_visitors = public.site_daily_stats.unique_visitors + case when p_is_unique then 1 else 0 end,
        updated_at = now();
$$;

revoke all on function public.record_site_visit(date, boolean) from public, anon, authenticated;
grant execute on function public.record_site_visit(date, boolean) to service_role;

-- Run this bootstrap only after the admin account has signed up and verified its email.
-- insert into public.admin_roles (user_id, role)
-- select id, 'admin' from auth.users
-- where lower(email) = lower('ah10med2013@gmail.com')
-- on conflict (user_id) do nothing;
