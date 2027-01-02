-- Alarms, heartbeats and end dates (D-0258): the one place where every scheduled job writes
-- that something is wrong. The app reads this list each minute and sends one email per alarm
-- (app/api/jobs/minute). Nothing here holds a name, a phone number or the text of a record.

create table private.alarms (
  id bigint generated always as identity primary key,
  kind text not null,
  key text not null,
  detail jsonb not null default '{}'::jsonb,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  times int not null default 1,
  -- Not raised again for this long: the fault is over and the alarm closes itself.
  quiet interval not null default interval '2 hours',
  -- Handed to the app for an email; handed out again after 5 minutes when the email did not go.
  given_at timestamptz,
  emailed_at timestamptz,
  cleared_at timestamptz
);
-- One open alarm per fault, however often it is raised.
create unique index alarms_open_uq on private.alarms (kind, key) where cleared_at is null;
alter table private.alarms enable row level security;
revoke all on private.alarms from public, anon, authenticated;

-- Things that must happen regularly. One rule finds everything late: at < now() - max_gap.
create table private.heartbeats (
  name text primary key,
  at timestamptz not null default now(),
  max_gap interval not null
);
alter table private.heartbeats enable row level security;
revoke all on private.heartbeats from public, anon, authenticated;

-- Things that end on a date and must be renewed before it. Never the thing itself, only its name.
create table private.deadlines (
  name text primary key,
  due_on date not null
);
alter table private.deadlines enable row level security;
revoke all on private.deadlines from public, anon, authenticated;

create or replace function private.raise_alarm(p_kind text, p_key text, p_detail jsonb default '{}', p_quiet interval default interval '2 hours')
returns void language plpgsql security definer set search_path = '' as $$
begin
  update private.alarms set last_at = now(), times = times + 1, detail = coalesce(p_detail, '{}'), quiet = p_quiet
  where kind = p_kind and key = p_key and cleared_at is null;
  if found then return; end if;
  -- A fault that comes back within 6 hours is the same fault: no second email.
  update private.alarms set cleared_at = null, last_at = now(), times = times + 1, detail = coalesce(p_detail, '{}'), quiet = p_quiet
  where id = (select id from private.alarms where kind = p_kind and key = p_key and cleared_at > now() - interval '6 hours' order by id desc limit 1);
  if found then return; end if;
  insert into private.alarms (kind, key, detail, quiet) values (p_kind, p_key, coalesce(p_detail, '{}'), p_quiet)
  on conflict (kind, key) where cleared_at is null do nothing;
end;
$$;

create or replace function private.clear_alarm(p_kind text, p_key text)
returns void language sql security definer set search_path = '' as $$
  update private.alarms set cleared_at = now() where kind = p_kind and key = p_key and cleared_at is null
$$;

-- For a state that is looked at every minute: raised while true, written at most once an hour.
create or replace function private.alarm_while(p_bad boolean, p_kind text, p_key text, p_detail jsonb default '{}')
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(p_bad, false) then
    perform private.clear_alarm(p_kind, p_key);
  elsif not exists (select 1 from private.alarms where kind = p_kind and key = p_key and cleared_at is null and last_at > now() - interval '1 hour') then
    perform private.raise_alarm(p_kind, p_key, p_detail, interval '3 hours');
  end if;
end;
$$;

create or replace function private.beat(p_name text, p_max_gap interval default null)
returns void language sql security definer set search_path = '' as $$
  insert into private.heartbeats (name, max_gap) values (p_name, coalesce(p_max_gap, interval '26 hours'))
  on conflict (name) do update set at = now(), max_gap = coalesce(p_max_gap, private.heartbeats.max_gap)
$$;

-- The error without what the record holds: our own codes and the database's own words stay, but
-- bracketed and quoted values, addresses and long numbers go. Free text from anywhere else goes too.
create or replace function private.safe_error(p_state text, p_message text)
returns text language sql immutable set search_path = '' as $$
  select case when p_state = 'P0001' and p_message not like 'QD:%' then p_state else left(p_state || ' ' || regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(p_message, ''),
    '\(.*\)', '(…)', 'g'), '".*"', '"…"', 'g'), '''.*''', '''…''', 'g'), '\S+@\S+', '…', 'g'), '\+?\d[\d\s-]{4,}', '… ', 'g'), 300) end
$$;

-- Nightly and hourly jobs that ran out of time and go on in a few minutes (private.job_again).
create table private.jobs_unfinished (
  job text primary key,
  at timestamptz not null default now()
);
alter table private.jobs_unfinished enable row level security;
revoke all on private.jobs_unfinished from public, anon, authenticated;

-- The database gives one run one time limit. Once it is used up nothing stops the rest of the
-- run any more, so every job ends at its next record and the others get their turn in a new run.
create or replace function private.job_time_is_up(p_job text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('qd.time_is_up', '1', true);
  if p_job in ('retention', 'generate_shifts', 'report_facts', 'forecast_snapshot', 'free_usernames') then
    insert into private.jobs_unfinished (job) values (p_job) on conflict (job) do nothing;
  end if;
end;
$$;
create or replace function private.job_must_end()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(current_setting('qd.time_is_up', true), '') = '1'
$$;

-- One record a job had to skip: written down, and raised as one alarm for that record.
create or replace function private.job_item_failed(p_job text, p_item text, p_entity uuid, p_state text, p_message text, p_quiet interval default interval '2 hours')
returns void language plpgsql security definer set search_path = '' as $$
declare v_error text := private.safe_error(p_state, p_message);
begin
  insert into private.job_failures (job, error) values (p_job, left(p_item || ' ' || v_error, 500));
  raise warning 'qudesk job % skipped %: %', p_job, p_item, v_error;
  -- "wait": a clash of two changes or a slow moment often passes by itself. Emailed only from the second time.
  perform private.raise_alarm('job_item', p_job || ':' || p_item,
    jsonb_build_object('job', p_job, 'item', p_item, 'organisation', (select org_number from public.entities where id = p_entity),
      'wait', p_state in ('40001', '40P01', '55P03', '57014')), p_quiet);
  if p_state = '57014' then perform private.job_time_is_up(p_job); end if;
end;
$$;

-- A skipped record is tried again after 15 minutes, not every minute; the nightly jobs wait longer.
create or replace function private.job_item_resting(p_job text, p_item text, p_for interval default interval '15 minutes')
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.alarms where kind = 'job_item' and key = p_job || ':' || p_item and cleared_at is null and last_at > now() - p_for)
$$;

create or replace function private.job_item_done(p_job text, p_item text)
returns void language sql security definer set search_path = '' as $$
  select private.clear_alarm('job_item', p_job || ':' || p_item)
$$;

create or replace function private.job_minute_task(p_job text, p_sql text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  execute p_sql;
  perform private.clear_alarm('job', p_job);
exception when query_canceled or others then
  insert into private.job_failures (job, error) values (p_job, private.safe_error(sqlstate, sqlerrm));
  raise warning 'qudesk job % failed: %', p_job, private.safe_error(sqlstate, sqlerrm);
  perform private.raise_alarm('job', p_job, jsonb_build_object('job', p_job));
  if sqlstate = '57014' then perform private.job_time_is_up(p_job); end if;
end;
$$;

-- Goes on with one job that ran out of time. The record that took too long rests meanwhile.
create or replace function private.job_again()
returns void language plpgsql security definer set search_path = '' as $$
declare v_job text;
begin
  delete from private.jobs_unfinished where job = (select u.job from private.jobs_unfinished u order by u.at limit 1 for update skip locked) returning job into v_job;
  if v_job is not null then perform private.job_minute_task(v_job, format('select private.%I()', 'job_' || v_job)); end if;
end;
$$;

revoke all on function private.raise_alarm(text, text, jsonb, interval), private.clear_alarm(text, text),
  private.alarm_while(boolean, text, text, jsonb), private.beat(text, interval), private.safe_error(text, text),
  private.job_item_failed(text, text, uuid, text, text, interval), private.job_item_resting(text, text, interval),
  private.job_time_is_up(text), private.job_must_end(), private.job_again(),
  private.job_item_done(text, text), private.job_minute_task(text, text) from public, anon, authenticated;
