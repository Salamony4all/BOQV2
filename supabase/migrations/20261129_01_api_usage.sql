-- AI calls each signed-in user makes on the app's own keys, per day (UTC).
-- Written only by the server (service role) through bump_api_usage(); no one else can read or write it.
create table if not exists public.api_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  units integer not null default 0 check (units >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

alter table public.api_usage enable row level security;
revoke all on public.api_usage from anon, authenticated;

-- Adds one call for today when the user is under the limit.
-- Returns the calls used today after this one, or 0 when the limit was already reached.
create or replace function public.bump_api_usage(p_user uuid, p_limit integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_units integer;
begin
  insert into public.api_usage as u (user_id, day, units)
  values (p_user, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, day) do update
    set units = u.units + 1, updated_at = now()
    where u.units < p_limit
  returning u.units into v_units;
  return coalesce(v_units, 0);
end;
$$;

revoke all on function public.bump_api_usage(uuid, integer) from public, anon, authenticated;
grant execute on function public.bump_api_usage(uuid, integer) to service_role;
