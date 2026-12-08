-- Nightly auto checkout at 11:59 PM {location} time, with a tenant switch (owner request,
-- decision-log D-0141), and counter types a {location} may create (#23, D-0141).
--
-- 1. The day-end sweep now runs for a {location} only when `checkout.day_end_enabled` is on
--    (default on; organisation level with a per-{location} override). It closes every visit
--    still open that was checked in before the latest 11:59 PM in the {location}'s time zone,
--    whatever the day-start hour says. The old rule ("the visit's business date + 23:59 has
--    passed") closed a visit checked in after midnight but before the day-start hour within a
--    minute, because such a visit belongs to the previous business date.
--    Each close is the usual close_visit: one `visit.checked_out` event (checkout_kind
--    day_end) plus a `queue.left` / `order.closed` event per open token and job, in one group,
--    so a manager's correction (correct_event) reverses the whole close. A visit whose
--    day-end close was reversed is left open until the next 11:59 PM.
--    Still-booked bookings become no-shows as before, whether the switch is on or off: that
--    is bookkeeping, not a checkout.
-- 2. `counters.create_types` (#23) becomes a list of the counter types a {location} may
--    create ("all_types" = all five). A trigger refuses a new counter or display of a type
--    that is off. Existing counters are never touched.

create or replace function private.day_end_mark(p_zone text)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  -- The latest 23:59 local time at or before now.
  select case when t <= now() then t else (((now() at time zone p_zone)::date - 1) + time '23:59') at time zone p_zone end
  from (select (((now() at time zone p_zone)::date) + time '23:59') at time zone p_zone as t) x
$$;

create or replace function private.job_day_end()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare l record; v record; b record; v_n int := 0; vv public.visits; v_mark timestamptz;
begin
  for l in
    select lo.id, lo.entity_id, lo.time_zone from public.locations lo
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
    where bk.status = 'booked' and ((bk.business_date + time '23:59') at time zone lo.time_zone) <= now()
  loop
    update public.bookings set status = 'closed', outcome = 'no_show' where id = b.id and status = 'booked';
    perform private.write_event(b.entity_id, b.location_id, 'booking.no_show', gen_random_uuid(), '{}', b.id);
  end loop;
  return v_n;
end;
$$;

-- #23: a new counter or display only of a type the {location} has on.
create or replace function private.check_counter_type_allowed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_allowed jsonb; v_type text;
begin
  v_type := case when tg_table_name = 'displays' then 'display' else to_jsonb(new) ->> 'type' end;
  v_allowed := private.setting_value(new.entity_id, 'counters.create_types', new.location_id);
  if v_allowed is null or jsonb_typeof(v_allowed) <> 'array' then return new; end if; -- "all_types"
  if not (v_allowed ? v_type) then perform private.fail('counter_type_off', v_type); end if;
  return new;
end;
$$;

create trigger counters_type_allowed before insert on public.counters
  for each row execute function private.check_counter_type_allowed();
create trigger displays_type_allowed before insert on public.displays
  for each row execute function private.check_counter_type_allowed();
