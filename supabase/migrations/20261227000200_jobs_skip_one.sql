-- One faulty record never stops a scheduled job for everyone else (D-0258). Each job handles
-- each record on its own: a record that fails is skipped, written down (private.job_failures),
-- raised as one alarm and tried again later. The rules of every job stay exactly as they were.
-- "others" leaves out a statement that ran out of time, so query_canceled is named beside it; a
-- run that is out of time ends at its next record (private.job_must_end).

create or replace function private.job_day_end()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare l record; v record; b record; v_n int := 0; vv public.visits; v_mark timestamptz; v_done boolean;
begin
  for l in
    select lo.id, lo.entity_id from public.locations lo
    where exists (select 1 from public.visits x where x.location_id = lo.id and x.status = 'open')
       or exists (select 1 from public.bookings x where x.location_id = lo.id and x.status = 'booked' and x.business_date <= (now() at time zone 'utc')::date + 1)
  loop
    exit when private.job_must_end();
    continue when private.job_item_resting('day_end', l.id::text);
    begin
      v_mark := private.day_end_mark(private.location_tz(l.id));
      if coalesce(private.setting_value(l.entity_id, 'checkout.day_end_enabled', l.id), 'true'::jsonb) = 'true'::jsonb then
        for v in
          select vi.id, vi.entity_id, vi.last_activity_at from public.visits vi
          where vi.location_id = l.id and vi.status = 'open' and vi.checked_in_at < v_mark
            and not private.job_item_resting('day_end', vi.id::text)
            -- A day-end close that a manager reversed after this mark stays reversed until the next one.
            and not exists (
              select 1 from public.events e
              where e.visit_id = vi.id and e.kind = 'visit.checked_out' and e.data ->> 'checkout_kind' = 'day_end'
                and e.occurred_at >= v_mark
                and exists (select 1 from public.events r where r.reverses_event_id = e.id))
        loop
          exit when private.job_must_end();
          begin
            select * into vv from public.visits where id = v.id for update skip locked;
            if vv.id is null or vv.status <> 'open' then continue; end if;
            perform private.close_visit(v.entity_id, gen_random_uuid(), vv, coalesce(v.last_activity_at, vv.checked_in_at), 'day_end');
            perform private.job_item_done('day_end', v.id::text);
            v_n := v_n + 1;
          exception when query_canceled or others then
            perform private.job_item_failed('day_end', v.id::text, v.entity_id, sqlstate, sqlerrm);
          end;
        end loop;
      end if;
      for b in
        select bk.id, bk.entity_id, bk.location_id from public.bookings bk
        where bk.location_id = l.id and bk.status = 'booked'
          and ((bk.business_date + time '23:59') at time zone private.location_tz(l.id)) <= now()
          and not private.job_item_resting('day_end', bk.id::text)
      loop
        exit when private.job_must_end();
        begin
          update public.bookings set status = 'closed', outcome = 'no_show' where id = b.id and status = 'booked';
          v_done := found;
          if v_done then
            perform private.write_event(b.entity_id, b.location_id, 'booking.no_show', gen_random_uuid(), '{}', b.id);
          end if;
          perform private.job_item_done('day_end', b.id::text);
        exception when query_canceled or others then
          perform private.job_item_failed('day_end', b.id::text, b.entity_id, sqlstate, sqlerrm);
        end;
      end loop;
      perform private.job_item_done('day_end', l.id::text);
    exception when query_canceled or others then
      perform private.job_item_failed('day_end', l.id::text, l.entity_id, sqlstate, sqlerrm);
    end;
  end loop;
  return v_n;
end;
$$;

create or replace function private.job_idle_checkout()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v record; v_n int := 0; v_hours int; vv public.visits;
begin
  for v in
    select vi.id, vi.entity_id, vi.location_id, last.kind, last.occurred_at
    from public.visits vi
    join lateral (select e.kind, e.occurred_at from public.events e
                  where e.visit_id = vi.id and e.kind not in ('event.undone', 'event.corrected', 'prompt.shown', 'prompt.answered', 'tag.set', 'tag.removed', 'visit.headcount_set')
                    and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
                  order by e.seq desc limit 1) last on true
    where vi.status = 'open'
      and (last.kind = 'touch.tapped' or last.kind like 'order.%')
      and not private.job_item_resting('idle_checkout', vi.id::text)
      and not exists (select 1 from public.queue_entries q where q.visit_id = vi.id and q.closed_at is null and q.state in ('waiting', 'moved_back', 'called', 'in_service'))
  loop
    exit when private.job_must_end();
    begin
      v_hours := coalesce((private.setting_value(v.entity_id, 'checkout.idle_hours', v.location_id) #>> '{}')::int, 2);
      if v.occurred_at > now() - make_interval(hours => v_hours) then continue; end if;
      select * into vv from public.visits where id = v.id for update skip locked;
      if vv.id is null or vv.status <> 'open' then continue; end if;
      perform private.close_visit(v.entity_id, gen_random_uuid(), vv, v.occurred_at, 'idle');
      perform private.job_item_done('idle_checkout', v.id::text);
      v_n := v_n + 1;
    exception when query_canceled or others then
      perform private.job_item_failed('idle_checkout', v.id::text, v.entity_id, sqlstate, sqlerrm);
    end;
  end loop;
  return v_n;
end;
$$;

-- The checks before each task are protected too: a check that fails counts as "work is due",
-- because the task itself finds and skips the one record that broke the check.
create or replace function private.job_minute()
returns void language plpgsql security definer set search_path = '' as $$
declare v_due boolean;
begin
  -- Day end: an open visit checked in before its location's last day-end mark, or a
  -- booking still "booked" after 23:59 of its own day.
  begin
    v_due := exists (select 1 from public.visits v join public.locations l on l.id = v.location_id
               where v.status = 'open' and v.checked_in_at < private.day_end_mark(private.location_tz(l.id)))
       or exists (select 1 from public.bookings b join public.locations l on l.id = b.location_id
                  where b.status = 'booked' and b.business_date <= (now() at time zone 'utc')::date + 1
                    and ((b.business_date + time '23:59') at time zone private.location_tz(l.id)) <= now());
  exception
    when query_canceled then
      insert into private.job_failures (job, error) values ('day_end', sqlstate);
      perform private.raise_alarm('job', 'day_end', jsonb_build_object('job', 'day_end'));
      return;
    when others then v_due := true;
  end;
  if v_due then perform private.job_minute_task('day_end', 'select private.job_day_end()'); end if;
  if private.job_must_end() then return; end if;

  -- Display health: a paired TV silent for 5 minutes and not yet alerted.
  if exists (select 1 from public.displays d
             where d.deleted_at is null and d.secret_hash is not null
               and coalesce(d.last_heartbeat_at, d.paired_at) < now() - interval '5 minutes'
               and (d.offline_alerted_at is null or d.offline_alerted_at < coalesce(d.last_heartbeat_at, d.paired_at))) then
    perform private.job_minute_task('display_health', 'select private.job_display_health()');
  end if;
  if private.job_must_end() then return; end if;

  -- Outbox: a message due now (job_outbox_kick also needs the app URL to post to).
  if exists (select 1 from public.outbox o where o.status = 'pending' and o.send_after <= now()) then
    perform private.job_minute_task('outbox', 'select private.job_outbox_kick()');
  end if;
  if private.job_must_end() then return; end if;

  -- Idle checkout: every fifth minute, as before.
  if extract(minute from now())::int % 5 = 0
     and exists (select 1 from public.visits v where v.status = 'open') then
    perform private.job_minute_task('idle_checkout', 'select private.job_idle_checkout()');
  end if;
end;
$$;

create or replace function private.job_display_health()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare d public.displays; v_n int := 0; v_user uuid;
begin
  for d in
    select * from public.displays
    where deleted_at is null and secret_hash is not null
      and coalesce(last_heartbeat_at, paired_at) < now() - interval '5 minutes'
      and (offline_alerted_at is null or offline_alerted_at < coalesce(last_heartbeat_at, paired_at))
      and not private.job_item_resting('display_health', id::text)
    for update skip locked
  loop
    exit when private.job_must_end();
    begin
      perform private.notify_permission(d.entity_id, 'displays.manage', 'display.offline',
        jsonb_build_object('text', format('%s offline 5 min', d.name)), '/settings/displays', d.location_id);
      for v_user in
        select u.id from public.users u join public.roles r on r.id = u.role_id and r.deleted_at is null
        where u.entity_id = d.entity_id and u.status = 'active' and u.phone is not null
          and (r.tier = 1 or exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_key = 'displays.manage'))
          and (r.tier = 1 or exists (select 1 from public.user_locations ul where ul.user_id = u.id and ul.location_id = d.location_id))
      loop
        perform private.enqueue_message(d.entity_id, d.location_id, 'tv_offline', null, v_user, null, null, null, jsonb_build_object('display_id', d.id));
      end loop;
      update public.displays set offline_alerted_at = now() where id = d.id;
      perform private.job_item_done('display_health', d.id::text);
      v_n := v_n + 1;
    exception when query_canceled or others then
      perform private.job_item_failed('display_health', d.id::text, d.entity_id, sqlstate, sqlerrm);
    end;
  end loop;
  return v_n;
end;
$$;

create or replace function private.job_retention()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare e record; c record; v_years int; v_removed int := 0; v_purged int := 0;
begin
  for e in select id from public.entities where status = 'active' and not private.job_item_resting('retention', id::text, interval '12 hours') loop
    exit when private.job_must_end();
    begin
      v_years := coalesce((private.setting_value(e.id, 'privacy.retention_years') #>> '{}')::int, 3);
      for c in
        select k.id from public.contacts k
        where k.entity_id = e.id and k.identity_removed_at is null and k.created_at < now() - make_interval(years => v_years)
          and not exists (select 1 from public.persons p join public.bookings b on b.person_id = p.id
                          where p.contact_id = k.id and b.created_at >= now() - make_interval(years => v_years))
          and not exists (select 1 from public.persons p join public.visits v on v.person_id = p.id
                          where p.contact_id = k.id and (v.checked_in_at >= now() - make_interval(years => v_years) or v.status = 'open'))
          and not exists (select 1 from public.consents s where s.contact_id = k.id and s.created_at >= now() - make_interval(years => v_years))
          and not private.job_item_resting('retention', k.id::text, interval '12 hours')
        limit 5000
      loop
        exit when private.job_must_end();
        begin
          if private.remove_identity(e.id, c.id, 'retention') then v_removed := v_removed + 1; end if;
          perform private.job_item_done('retention', c.id::text);
        exception when query_canceled or others then
          -- An open visit that started meanwhile is not a fault: next night.
          if sqlerrm <> 'QD:open_visit' then
            perform private.job_item_failed('retention', c.id::text, e.id, sqlstate, sqlerrm, interval '50 hours');
          end if;
        end;
      end loop;
      perform private.job_item_done('retention', e.id::text);
    exception when query_canceled or others then
      perform private.job_item_failed('retention', e.id::text, e.id, sqlstate, sqlerrm, interval '50 hours');
    end;
  end loop;
  if private.job_must_end() or private.job_item_resting('retention', 'old_messages', interval '12 hours') then
    return jsonb_build_object('removed', v_removed, 'outbox_purged', 0);
  end if;
  begin
    delete from public.outbox where created_at < now() - interval '90 days';
    get diagnostics v_purged = row_count;
    perform private.job_item_done('retention', 'old_messages');
  exception when query_canceled or others then
    perform private.job_item_failed('retention', 'old_messages', null, sqlstate, sqlerrm, interval '50 hours');
  end;
  return jsonb_build_object('removed', v_removed, 'outbox_purged', v_purged);
end;
$$;

-- The planning of one location, as before, but a faulty pattern no longer makes nothing in silence.
create or replace function private.generate_shifts(p_location uuid, p_from date, p_to date, p_pattern uuid default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  sp public.shift_patterns;
  d date;
  v_made int := 0;
begin
  for sp in select * from public.shift_patterns where location_id = p_location and deleted_at is null
      and (p_pattern is null or id = p_pattern) loop
    for d in select g::date from generate_series(greatest(p_from, sp.valid_from), least(p_to, coalesce(sp.valid_to, p_to)), interval '1 day') g
        where extract(isodow from g) = sp.weekday loop
      continue when exists (select 1 from public.closed_dates where location_id = p_location and date = d);
      continue when exists (select 1 from public.shifts where pattern_id = sp.id and business_date = d);
      begin
        perform private.insert_shift(sp.entity_id, p_location, jsonb_build_object(
          'date', d, 'start', to_char(sp.start_time, 'HH24:MI'), 'end', to_char(sp.end_time, 'HH24:MI'),
          'counter_id', sp.counter_id, 'provider_id', sp.provider_id, 'hall_id', sp.hall_id,
          'prebook_cap', sp.caps ->> 'prebook_cap', 'prebook_block', sp.caps ->> 'prebook_block',
          'walkin_cap', sp.caps ->> 'walkin_cap', 'walkin_block', sp.caps ->> 'walkin_block',
          'online_cap', sp.caps ->> 'online_cap', 'online_block', sp.caps ->> 'online_block',
          'overrun_minutes', sp.overrun_minutes), sp.id, false);
        v_made := v_made + 1;
      exception when others then
        -- Normal: a hand-made shift holds this slot and wins, or what the pattern used was removed.
        -- Anything else is a fault of the pattern; the nightly job reports it.
        if p_pattern is null and sqlerrm not in ('QD:overlaps_counter', 'QD:overlaps_provider', 'QD:date_closed',
            'QD:invalid_counter', 'QD:not_a_service_counter', 'QD:invalid_provider', 'QD:invalid_hall') then
          perform private.job_item_failed('generate_shifts', sp.id::text, sp.entity_id, sqlstate, sqlerrm, interval '50 hours');
          exit;
        end if;
      end;
    end loop;
  end loop;
  return v_made;
end;
$$;

create or replace function private.job_generate_shifts()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare l record; v_total int := 0; v_today date;
begin
  for l in select loc.id, loc.entity_id from public.locations loc join public.entities e on e.id = loc.entity_id
      where loc.deleted_at is null and e.status = 'active'
        and exists (select 1 from public.shift_patterns sp where sp.location_id = loc.id and sp.deleted_at is null)
        and not private.job_item_resting('generate_shifts', loc.id::text, interval '12 hours') loop
    exit when private.job_must_end();
    begin
      v_today := private.business_date(l.id);
      v_total := v_total + private.generate_shifts(l.id, v_today, v_today + 83);
      perform private.job_item_done('generate_shifts', l.id::text);
    exception when query_canceled or others then
      perform private.job_item_failed('generate_shifts', l.id::text, l.entity_id, sqlstate, sqlerrm, interval '50 hours');
    end;
  end loop;
  return v_total;
end;
$$;

create or replace function private.job_report_facts()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare l record; d date; v_today date; v_n int := 0;
begin
  for l in select id, entity_id from public.locations where deleted_at is null and not private.job_item_resting('report_facts', id::text, interval '12 hours') loop
    exit when private.job_must_end();
    begin
      v_today := private.business_date(l.id);
      for d in select generate_series(v_today - 7, v_today - 1, interval '1 day')::date loop
        exit when private.job_must_end();
        continue when private.job_item_resting('report_facts', l.id || ' ' || d, interval '12 hours');
        if not exists (select 1 from private.report_days r where r.location_id = l.id and r.business_date = d and r.built_at > now() - interval '24 hours') then
          begin
            perform private.build_report_day(l.id, d);
            perform private.job_item_done('report_facts', l.id || ' ' || d);
            v_n := v_n + 1;
          exception when query_canceled or others then
            perform private.job_item_failed('report_facts', l.id || ' ' || d, l.entity_id, sqlstate, sqlerrm, interval '15 hours');
          end;
        end if;
      end loop;
      perform private.job_item_done('report_facts', l.id::text);
    exception when query_canceled or others then
      perform private.job_item_failed('report_facts', l.id::text, l.entity_id, sqlstate, sqlerrm, interval '15 hours');
    end;
  end loop;
  return v_n;
end;
$$;

create or replace function private.job_forecast_snapshot()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare s public.shifts; v_n int := 0;
begin
  for s in
    select * from public.shifts sh
    where sh.status = 'active' and sh.starts_at between now() and now() + interval '60 minutes'
      and not exists (select 1 from public.bracket_forecasts f where f.shift_id = sh.id)
      and not private.job_item_resting('forecast_snapshot', sh.id::text, interval '1 hour')
  loop
    exit when private.job_must_end();
    begin
      insert into public.bracket_forecasts (entity_id, location_id, shift_id, provider_id, business_date, bracket_start, bracket_end, capacity, predicted_percent)
      select s.entity_id, s.location_id, s.id, s.provider_id, s.business_date, f.bracket_start, f.bracket_end, f.capacity, least(f.percent, 999)
      from private.bracket_fill(private.bracket_inputs(s.id) || jsonb_build_object('is_today', false)) f
      on conflict do nothing;
      perform private.job_item_done('forecast_snapshot', s.id::text);
      v_n := v_n + 1;
    exception when query_canceled or others then
      perform private.job_item_failed('forecast_snapshot', s.id::text, s.entity_id, sqlstate, sqlerrm);
    end;
  end loop;
  return v_n;
end;
$$;

create or replace function private.job_free_usernames()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare u record; n int := 0; v_new text;
begin
  for u in
    select id, entity_id, username from public.users
    where status = 'deactivated' and deactivated_at < now() - interval '12 months'
      and username !~ '^freed-[0-9a-f]{20}$'
      and not private.job_item_resting('free_usernames', id::text, interval '12 hours')
    limit 1000
  loop
    exit when private.job_must_end();
    begin
      v_new := 'freed-' || left(replace(u.id::text, '-', ''), 20);
      update public.users set username = v_new where id = u.id;
      perform private.audit(u.entity_id, 'users.username_freed', 'user', u.id::text,
        jsonb_build_object('before', u.username, 'after', v_new), null, 'system');
      perform private.job_item_done('free_usernames', u.id::text);
      n := n + 1;
    exception when query_canceled or others then
      perform private.job_item_failed('free_usernames', u.id::text, u.entity_id, sqlstate, sqlerrm, interval '50 hours');
    end;
  end loop;
  return n;
end;
$$;

revoke all on function private.job_day_end(), private.job_idle_checkout(), private.job_minute(), private.job_display_health(),
  private.job_retention(), private.job_generate_shifts(), private.generate_shifts(uuid, date, date, uuid), private.job_report_facts(), private.job_forecast_snapshot(),
  private.job_free_usernames() from public, anon, authenticated;

-- A record that another change holds is left after 10 seconds, so it cannot use up the time of the rest.
alter function private.job_day_end() set lock_timeout = '10s';
alter function private.job_idle_checkout() set lock_timeout = '10s';
alter function private.job_display_health() set lock_timeout = '10s';
alter function private.job_retention() set lock_timeout = '10s';
alter function private.job_generate_shifts() set lock_timeout = '10s';
alter function private.job_report_facts() set lock_timeout = '10s';
alter function private.job_forecast_snapshot() set lock_timeout = '10s';
alter function private.job_free_usernames() set lock_timeout = '10s';

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('qudesk-again', '*/5 * * * *', 'select private.job_again()');
  end if;
end;
$$;
