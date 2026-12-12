-- Fix: the nightly auto checkout (D-0141) never ran at a {location} that inherits its
-- organisation's time zone (locations.time_zone is null; private.location_tz falls back to
-- entities.default_time_zone). The sweep and its every-minute check read locations.time_zone
-- directly, so the 11:59 PM mark was null, no visit ever compared as "before the mark", and
-- open visits, their {token_plural} and the {hall} count stayed until the idle timer or the
-- desk closed them. Still-booked {booking_plural} never became no-shows there either.
-- Both functions now use private.location_tz, the same zone every screen uses. Nothing else
-- changes: the first run after this migration closes what the missed nights left open,
-- as reversible event groups, exactly as the nightly run would have.

create or replace function private.job_day_end()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare l record; v record; b record; v_n int := 0; vv public.visits; v_mark timestamptz;
begin
  for l in
    select lo.id, lo.entity_id, private.location_tz(lo.id) as time_zone from public.locations lo
    where exists (select 1 from public.visits x where x.location_id = lo.id and x.status = 'open')
  loop
    if coalesce(private.setting_value(l.entity_id, 'checkout.day_end_enabled', l.id), 'true'::jsonb) <> 'true'::jsonb then continue; end if;
    v_mark := private.day_end_mark(l.time_zone);
    for v in
      select vi.id, vi.entity_id, vi.last_activity_at from public.visits vi
      where vi.location_id = l.id and vi.status = 'open' and vi.checked_in_at < v_mark
        -- A day-end close that a manager reversed after this mark stays reversed until the next one.
        and not exists (
          select 1 from public.events e
          where e.visit_id = vi.id and e.kind = 'visit.checked_out' and e.data ->> 'checkout_kind' = 'day_end'
            and e.occurred_at >= v_mark
            and exists (select 1 from public.events r where r.reverses_event_id = e.id))
    loop
      select * into vv from public.visits where id = v.id for update skip locked;
      if vv.id is null or vv.status <> 'open' then continue; end if;
      perform private.close_visit(v.entity_id, gen_random_uuid(), vv, coalesce(v.last_activity_at, vv.checked_in_at), 'day_end');
      v_n := v_n + 1;
    end loop;
  end loop;
  for b in
    select bk.id, bk.entity_id, bk.location_id from public.bookings bk join public.locations lo on lo.id = bk.location_id
    where bk.status = 'booked' and ((bk.business_date + time '23:59') at time zone private.location_tz(lo.id)) <= now()
  loop
    update public.bookings set status = 'closed', outcome = 'no_show' where id = b.id and status = 'booked';
    perform private.write_event(b.entity_id, b.location_id, 'booking.no_show', gen_random_uuid(), '{}', b.id);
  end loop;
  return v_n;
end;
$$;

create or replace function private.job_minute()
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Day end: an open visit checked in before its location's last day-end mark, or a
  -- booking still "booked" after 23:59 of its own day.
  if exists (select 1 from public.visits v join public.locations l on l.id = v.location_id
             where v.status = 'open' and v.checked_in_at < private.day_end_mark(private.location_tz(l.id)))
     or exists (select 1 from public.bookings b join public.locations l on l.id = b.location_id
                where b.status = 'booked' and b.business_date <= (now() at time zone 'utc')::date + 1
                  and ((b.business_date + time '23:59') at time zone private.location_tz(l.id)) <= now()) then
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
revoke all on function private.job_day_end() from public, anon, authenticated;
