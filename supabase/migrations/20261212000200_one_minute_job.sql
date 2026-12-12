-- v6 §13.3 cure C7 (rule A23): one every-minute scheduled job instead of three.
-- private.job_minute() runs each task in turn, skips a task when a cheap check on a
-- partial index shows no work is due, and records each task's failure on its own
-- (private.job_failures plus a WARNING in the database log) so one failing task neither
-- hides nor blocks the others. Idle checkout keeps its five-minute rhythm inside it.

create table if not exists private.job_failures (
  id bigint generated always as identity primary key,
  job text not null,
  error text not null,
  failed_at timestamptz not null default now()
);
create index if not exists job_failures_failed_at_idx on private.job_failures (failed_at desc);
alter table private.job_failures enable row level security;
revoke all on private.job_failures from public, anon, authenticated;

-- The early-exit checks read these partial indexes.
create index if not exists visits_open_checked_in_idx on public.visits (location_id, checked_in_at) where status = 'open';
create index if not exists bookings_booked_date_idx on public.bookings (business_date, location_id) where status = 'booked';

create or replace function private.job_minute_task(p_job text, p_sql text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  execute p_sql;
exception when others then
  insert into private.job_failures (job, error) values (p_job, left(sqlstate || ' ' || sqlerrm, 500));
  raise warning 'qudesk job % failed: % %', p_job, sqlstate, sqlerrm;
end;
$$;

create or replace function private.job_minute()
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Day end: an open visit checked in before its location's last day-end mark, or a
  -- booking still "booked" after 23:59 of its own day.
  if exists (select 1 from public.visits v join public.locations l on l.id = v.location_id
             where v.status = 'open' and v.checked_in_at < private.day_end_mark(l.time_zone))
     or exists (select 1 from public.bookings b join public.locations l on l.id = b.location_id
                where b.status = 'booked' and b.business_date <= (now() at time zone 'utc')::date + 1
                  and ((b.business_date + time '23:59') at time zone l.time_zone) <= now()) then
    perform private.job_minute_task('day_end', 'select private.job_day_end()');
  end if;

  -- Display health: a paired TV silent for 5 minutes and not yet alerted.
  if exists (select 1 from public.displays d
             where d.deleted_at is null and d.secret_hash is not null
               and coalesce(d.last_heartbeat_at, d.paired_at) < now() - interval '5 minutes'
               and (d.offline_alerted_at is null or d.offline_alerted_at < coalesce(d.last_heartbeat_at, d.paired_at))) then
    perform private.job_minute_task('display_health', 'select private.job_display_health()');
  end if;

  -- Outbox: a message due now (job_outbox_kick also needs the app URL to post to).
  if exists (select 1 from public.outbox o where o.status = 'pending' and o.send_after <= now()) then
    perform private.job_minute_task('outbox', 'select private.job_outbox_kick()');
  end if;

  -- Idle checkout: every fifth minute, as before.
  if extract(minute from now())::int % 5 = 0
     and exists (select 1 from public.visits v where v.status = 'open') then
    perform private.job_minute_task('idle_checkout', 'select private.job_idle_checkout()');
  end if;
end;
$$;

revoke all on function private.job_minute() from public, anon, authenticated;
revoke all on function private.job_minute_task(text, text) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job
      where jobname in ('qudesk-day-end', 'qudesk-display-health', 'qudesk-outbox', 'qudesk-idle-checkout');
    if exists (select 1 from cron.job where jobname = 'qudesk-minute') then
      perform cron.unschedule('qudesk-minute');
    end if;
    perform cron.schedule('qudesk-minute', '* * * * *', 'select private.job_minute()');
  end if;
end;
$$;
