-- "Refresh the demo" (D-0374): a made-up week up to today, for the demo organisation and nothing
-- else. Days that have visitors stay as they are, so a second press adds nothing. No daily job.
-- The people are made up. While the demo has a connection for SMS or WhatsApp it is refused,
-- because a made-up number may belong to somebody.

insert into private.app_config (key, value) select 'demo_organisation', id::text from public.entities where slug = 'demo' on conflict (key) do nothing;

-- Served visitors of a shift, one after another: from its start to its end, or to 20 minutes ago.
create function private.demo_shift(s public.shifts, p_day_no int, p_desk uuid, p_reception uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  c_first constant text[] := array['Aarav', 'Aditi', 'Ananya', 'Arun', 'Ayesha', 'Deepika', 'Dev', 'Divya', 'Farhan', 'Gaurav', 'Harish', 'Jaya', 'Kabir', 'Kavya', 'Kiran', 'Lakshmi', 'Mahesh', 'Meenakshi', 'Nandini', 'Neha', 'Nikhil', 'Pooja', 'Priya'];
  c_last constant text[] := array['Nair', 'Sharma', 'Menon', 'Patel', 'Reddy', 'Khan', 'Iyer', 'Das', 'Gupta', 'Joseph', 'Kulkarni', 'Pillai', 'Rao', 'Shaikh', 'Singh', 'Thomas', 'Varma'];
  v_live boolean := s.business_date = private.business_date(s.location_id);
  v_stop timestamptz := case when v_live then least(s.ends_at, now() - interval '20 minutes') else s.ends_at end;
  v_target int; v_user uuid; v_token int; v_at timestamptz := s.starts_at; v_secs int; v_n int := 0; v_in timestamptz; v_open boolean; v_kind text;
  v_contact uuid; v_person uuid; v_booking uuid; v_visit uuid; v_entry uuid; v_data jsonb; v_name text; v_phone text; k int;
  v_most int := least(coalesce(s.prebook_cap, 10) + coalesce(s.walkin_cap, 10), 40);
begin
  select greatest(p.target_minutes, 4), p.user_id into v_target, v_user from public.providers p where p.id = s.provider_id;
  v_data := jsonb_build_object('business_date', s.business_date, 'provider_id', s.provider_id);
  select greatest(coalesce((select max(v.token_number) from public.visits v where v.location_id = s.location_id and v.business_date = s.business_date and v.token_series = 'main'), 0),
    coalesce((select t.last_number from public.token_counters t where t.location_id = s.location_id and t.business_date = s.business_date and t.series = 'main'), 0),
    (select l.token_start - 1 from public.locations l where l.id = s.location_id)) into v_token;
  while v_n < v_most loop
    -- Around the target, and always the same for the same day: the middle one is the target itself.
    v_secs := 60 * (v_target + (array[0, -2, 1, 3, -1, 0, 2, -3, 0])[1 + (v_n + p_day_no) % 9]);
    exit when v_at + make_interval(secs => v_secs) > v_stop;
    v_n := v_n + 1; v_token := v_token + 1;
    v_in := greatest(v_at - make_interval(mins => 4 + (v_token * 7) % 9), s.starts_at - interval '10 minutes');
    v_kind := case when v_n % 3 = 1 then 'booking' else 'walk_in' end;
    v_name := c_first[1 + (v_token * 7 + p_day_no * 5) % 23] || ' ' || c_last[1 + (v_token * 3 + p_day_no) % 17];
    v_phone := '+917000' || lpad((p_day_no % 1000)::text, 3, '0') || lpad((v_token % 1000)::text, 3, '0');
    -- The last two of a shift that is running are still inside.
    v_open := v_live and s.ends_at > now() and v_at + make_interval(secs => v_secs * 3 + 60) > v_stop;
    select c.id into v_contact from public.contacts c where c.entity_id = s.entity_id and c.phone_e164 = v_phone;
    if v_contact is null then insert into public.contacts (entity_id, phone_e164) values (s.entity_id, v_phone) returning id into v_contact; end if;
    insert into public.persons (entity_id, contact_id, name) values (s.entity_id, v_contact, v_name) returning id into v_person;
    v_booking := null;
    if v_kind = 'booking' then
      insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind, source_counter_id, source_user_id, status, outcome, created_at)
      values (s.entity_id, s.location_id, v_person, s.id, s.provider_id, s.business_date, s.starts_at + interval '30 minutes' * floor(extract(epoch from v_at - s.starts_at) / 1800),
        private.next_booking_reference(s.entity_id, s.business_date), extract(year from s.business_date)::int, 'counter', p_desk, p_reception, 'closed', 'checked_in', v_in - interval '1 day') returning id into v_booking;
    end if;
    insert into public.visits (entity_id, location_id, business_date, person_id, booking_id, kind, token_series, token_number, hall_id, first_provider_id, source_counter_id, status, outcome,
      checked_in_at, checked_out_at, checkout_kind, last_activity_at, created_by, created_at)
    values (s.entity_id, s.location_id, s.business_date, v_person, v_booking, v_kind, 'main', v_token, s.hall_id, s.provider_id, p_desk, case when v_open then 'open' else 'closed' end, case when not v_open then 'complete' end,
      v_in, case when not v_open then v_at + make_interval(secs => v_secs) end, case when not v_open then 'idle' end, v_at + make_interval(secs => v_secs), p_reception, v_in) returning id into v_visit;
    insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at, closed_at)
    values (s.entity_id, s.location_id, s.queue_id, v_visit, s.id, s.provider_id, extract(epoch from v_in), 'served', v_in, v_in, v_at + make_interval(secs => v_secs)) returning id into v_entry;
    insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, queue_entry_id, data)
    values (s.entity_id, s.location_id, v_in, gen_random_uuid(), case v_kind when 'booking' then 'visit.checked_in' else 'visit.walk_in' end, p_reception, p_desk, v_visit, v_entry, v_data),
      (s.entity_id, s.location_id, v_at, gen_random_uuid(), 'queue.called', v_user, s.counter_id, v_visit, v_entry, v_data),
      (s.entity_id, s.location_id, v_at + make_interval(secs => v_secs), gen_random_uuid(), 'queue.served', v_user, s.counter_id, v_visit, v_entry, v_data || jsonb_build_object('service_seconds', v_secs, 'low_confidence', false));
    v_at := v_at + make_interval(secs => v_secs + 60 * ((v_token * 5) % 3));
  end loop;
  -- The desk goes on counting after these.
  if v_n > 0 then
    insert into public.token_counters (entity_id, location_id, business_date, series, last_number) values (s.entity_id, s.location_id, s.business_date, 'main', v_token)
    on conflict (location_id, business_date, series) do update set last_number = greatest(public.token_counters.last_number, excluded.last_number);
  end if;
  -- One or two bookings of each past shift where nobody came.
  if not v_live then
    for k in 0 .. (p_day_no + coalesce(s.prebook_cap, 0)) % 2 loop
      insert into public.persons (entity_id, name) values (s.entity_id, c_first[1 + (p_day_no * 3 + k * 11) % 23] || ' ' || c_last[1 + (p_day_no * 5 + k) % 17]) returning id into v_person;
      insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind, source_counter_id, source_user_id, no_mobile, status, outcome, created_at)
      values (s.entity_id, s.location_id, v_person, s.id, s.provider_id, s.business_date, s.starts_at + interval '30 minutes' * (1 + 2 * k), private.next_booking_reference(s.entity_id, s.business_date),
        extract(year from s.business_date)::int, 'counter', p_desk, p_reception, true, 'closed', 'no_show', s.starts_at - interval '2 days');
    end loop;
  end if;
  return v_n;
end;
$$;

-- After their service, about a third stop at another counter and about a fifth get a job there.
create function private.demo_onward(p_location uuid, p_day date, p_visits uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare v record; v_touch uuid; v_touch_user uuid; pl record; v_h int; v_at timestamptz; v_ready timestamptz; v_got timestamptz; v_order uuid; v_last int; st record; v_cid uuid;
begin
  select c.id, (select uc.user_id from public.user_counters uc where uc.counter_id = c.id limit 1) into v_touch, v_touch_user
    from public.counters c where c.location_id = p_location and c.type = 'touchpoint' and c.deleted_at is null order by c.number limit 1;
  select p.id, x.id as version, e.counter_id as desk, (select uc.user_id from public.user_counters uc where uc.counter_id = e.counter_id limit 1) as desk_user into pl
    from public.pipelines p join public.pipeline_versions x on x.pipeline_id = p.id and x.version = p.current_version
    join public.pipeline_entry_counters e on e.pipeline_id = p.id where p.location_id = p_location and p.deleted_at is null order by p.created_at limit 1;
  for v in select i.id, i.entity_id, i.first_provider_id as provider, i.last_activity_at as served from public.visits i where i.id = any (p_visits) and i.status = 'closed' loop
    v_h := abs(hashtext(v.id::text)) % 100; v_at := null;
    if v_h < 34 and v_touch is not null then
      v_at := v.served + make_interval(mins => 2 + v_h % 5); v_cid := gen_random_uuid();
      insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, data)
      values (v.entity_id, p_location, v_at, v_cid, 'touch.tapped', v_touch_user, v_touch, v.id, jsonb_build_object('group', v_cid, 'credited_provider_id', v.provider, 'business_date', p_day));
    elsif v_h >= 80 and pl.id is not null then
      v_at := v.served + make_interval(mins => 4 + v_h % 6); v_ready := v_at + make_interval(mins => 14 + v_h % 20); v_got := v_ready + make_interval(mins => 2 + v_h % 9); v_cid := gen_random_uuid();
      -- A job that would end after now is not begun: nothing lies in the future.
      continue when v_got > now();
      select max(s.position) into v_last from public.pipeline_stages s where s.pipeline_version_id = pl.version;
      insert into public.pipeline_orders (entity_id, location_id, pipeline_id, pipeline_version_id, visit_id, entry_counter_id, stage_position, status, opened_at, stage_entered_at, started_at, ready_at, collected_at, closed_at, created_at)
      values (v.entity_id, p_location, pl.id, pl.version, v.id, pl.desk, v_last, 'collected', v_at, v_ready, v_at + (v_ready - v_at) / greatest(v_last - 1, 1), v_ready, v_got, v_got, v_at) returning id into v_order;
      for st in select s.position, s.name, s.counter_id from public.pipeline_stages s where s.pipeline_version_id = pl.version order by s.position loop
        insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, pipeline_order_id, data)
        values (v.entity_id, p_location, v_at + (v_ready - v_at) * (st.position - 1) / greatest(v_last - 1, 1), case st.position when 1 then v_cid else gen_random_uuid() end,
          case st.position when 1 then 'order.created' when v_last then 'order.ready' else 'order.stage_advanced' end,
          case st.position when 1 then pl.desk_user else (select uc.user_id from public.user_counters uc where uc.counter_id = st.counter_id limit 1) end, case st.position when 1 then pl.desk else st.counter_id end, v.id, v_order,
          case st.position when 1 then jsonb_build_object('group', v_cid, 'pipeline_id', pl.id, 'stage', 1, 'stage_name', st.name, 'business_date', p_day)
            else jsonb_build_object('stage', st.position, 'stage_name', st.name, 'stage_seconds', extract(epoch from (v_ready - v_at) / greatest(v_last - 1, 1))::int, 'business_date', p_day) end);
      end loop;
      insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, pipeline_order_id, data)
      values (v.entity_id, p_location, v_got, gen_random_uuid(), 'order.collected', pl.desk_user, pl.desk, v.id, v_order, jsonb_build_object('business_date', p_day));
      v_at := v_got;
    end if;
    if v_at is not null then
      v_at := least(v_at + interval '2 minutes', now());
      update public.visits set checked_out_at = v_at, last_activity_at = v_at where id = v.id;
    end if;
  end loop;
end;
$$;

-- One day of one location. Answers how many visitors it wrote.
create function private.demo_day(p_location uuid, p_day date)
returns int language plpgsql security definer set search_path = '' as $$
declare
  l public.locations; v_today date := private.business_date(p_location); s public.shifts; o public.shifts; pr record; v_new uuid[]; v_n int := 0; v_made int;
  v_day_no int := abs(p_day - date '2026-01-01'); v_desk uuid; v_reception uuid; v_start timestamptz; v_end timestamptz; v_day_end timestamptz; v_person uuid; v_claims text := current_setting('request.jwt.claims', true); k int; v_link uuid;
begin
  select * into l from public.locations where id = p_location;
  perform private.lock_branch(p_location);
  select c.id, (select uc.user_id from public.user_counters uc where uc.counter_id = c.id limit 1) into v_desk, v_reception
    from public.counters c where c.location_id = p_location and c.type = 'front_desk' and c.deleted_at is null order by c.number limit 1;
  select b.id into v_link from public.booking_links b where b.location_id = p_location limit 1;
  v_day_end := ((v_today + 1)::timestamp + make_interval(hours => l.day_start_hour)) at time zone private.location_tz(p_location);

  -- A working day without a shift, and today without one that is running, borrow from the latest one.
  for pr in select x.provider_id from public.provider_locations x join public.providers p on p.id = x.provider_id where x.location_id = p_location and p.deleted_at is null order by p.name loop
    select * into o from public.shifts x where x.location_id = p_location and x.provider_id = pr.provider_id and x.status = 'active' order by x.starts_at < now() desc, x.starts_at desc limit 1;
    continue when o.id is null or p_day > v_today;
    v_start := null;
    if p_day < v_today then
      continue when extract(isodow from p_day) = 7 or exists (select 1 from public.shifts x where x.provider_id = pr.provider_id and x.business_date = p_day and x.status = 'active');
      v_start := o.starts_at + make_interval(days => p_day - o.business_date); v_end := o.ends_at + make_interval(days => p_day - o.business_date);
    elsif not exists (select 1 from public.shifts x where x.provider_id = pr.provider_id and x.status = 'active' and x.starts_at <= now() and x.ends_at > now() + interval '30 minutes') then
      select greatest(coalesce(max(x.ends_at) filter (where x.ends_at <= now()), now() - interval '150 minutes'), to_timestamp(floor(extract(epoch from now() - interval '150 minutes') / 1800) * 1800)),
          least(coalesce(min(x.starts_at) filter (where x.starts_at > now()), v_day_end), now() + interval '3 hours')
        into v_start, v_end from public.shifts x where x.business_date = p_day and x.status = 'active' and (x.provider_id = pr.provider_id or x.counter_id = o.counter_id);
      if v_start > now() - interval '20 minutes' or v_end < now() + interval '45 minutes' then v_start := null; end if;
    end if;
    if v_start is not null then
      begin
        insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at, prebook_cap, walkin_cap, online_cap)
        values (l.entity_id, p_location, pr.provider_id, o.counter_id, o.queue_id, o.hall_id, p_day, v_start, v_end, 12, 14, 4);
      exception when exclusion_violation then null; -- the counter or the person is busy then
      end;
    end if;
  end loop;

  -- What the real functions write below carries the name of the person at the desk.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_reception)::text, true);
  for s in select * from public.shifts x where x.location_id = p_location and x.business_date = p_day and x.status = 'active' order by x.starts_at, x.id loop
    if p_day <= v_today and s.starts_at < now() and not exists (select 1 from public.queue_entries q where q.shift_id = s.id) then
      v_made := private.demo_shift(s, v_day_no, v_desk, v_reception);
      v_n := v_n + v_made;
      select array_agg(q.visit_id) into v_new from public.queue_entries q where q.shift_id = s.id;
      perform private.demo_onward(p_location, p_day, v_new);
      -- Now: a few wait and one is called.
      if p_day = v_today and private.shift_running(s) then
        for k in 1 .. 3 loop
          select p.id into v_person from public.persons p join public.contacts c on c.id = p.contact_id join public.visits v on v.person_id = p.id where v.location_id = p_location and v.business_date < p_day and c.phone_e164 like '+917000%' and p.name is not null and p.identity_removed_at is null
            order by md5(p.id::text || s.id::text || k) limit 1;
          if v_person is not null then
            perform private.open_visit(l.entity_id, gen_random_uuid(), 'walk_in', 'main', v_person, null, s, 1, v_desk, false, false);
            v_n := v_n + 1;
          end if;
        end loop;
        perform private.call_entry(l.entity_id, s.counter_id, gen_random_uuid(), (private.line_ids(s))[1], s, 'queue.called') where (private.line_ids(s))[1] is not null;
      end if;
    end if;
    -- People who booked online for later today and the next days.
    if p_day >= v_today and s.ends_at > now() + interval '1 hour' then
      for k in 0 .. 3 loop
        exit when (select count(*) from public.bookings b where b.shift_id = s.id and b.status = 'booked') >= 4;
        begin
          select p.id into v_person from public.persons p join public.contacts c on c.id = p.contact_id where p.entity_id = l.entity_id and c.phone_e164 like '+917000%' and p.name is not null and p.identity_removed_at is null order by md5(p.id::text || s.id::text || k || 'b') limit 1;
          exit when v_person is null;
          perform private.insert_booking(l.entity_id, gen_random_uuid(), v_person, s.id,
            jsonb_build_object('bracket_start', s.starts_at + interval '30 minutes' * ((k * 3 + v_day_no) % greatest(1, floor(extract(epoch from s.ends_at - s.starts_at) / 1800)::int))), 'link', v_link);
        exception when raise_exception then null; -- full, or too soon: the next one
        end;
      end loop;
    end if;
  end loop;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  if v_n > 0 and p_day < v_today then perform private.build_report_day(p_location, p_day); end if;
  return v_n;
end;
$$;

-- The console asks for one day at a time, so that each call is short: from 7 days back to 3 days ahead.
create function public.console_refresh_demo(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p_offset int)
returns int language plpgsql security definer set search_path = '' as $$
declare b record; l record; v_day date; v_n int := 0;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_refresh_demo', p_org_number);
  if b.prior is not null then return 0; end if;
  if not exists (select 1 from private.app_config a where a.key = 'demo_organisation' and a.value = b.entity::text) then perform private.fail('demo_only'); end if;
  if (select e.status from public.entities e where e.id = b.entity) <> 'active' then perform private.fail('demo_suspended'); end if;
  if private.channel_active(b.entity, 'sms') or private.channel_active(b.entity, 'whatsapp') then perform private.fail('demo_sends'); end if;
  if p_offset is null or p_offset not between -7 and 3 then perform private.fail('invalid_date'); end if;
  for l in select x.id from public.locations x where x.entity_id = b.entity and x.deleted_at is null order by x.created_at loop
    v_day := private.business_date(l.id) + p_offset;
    v_n := v_n + private.demo_day(l.id, v_day);
  end loop;
  if v_n > 0 then perform private.console_log(b.admin, 'demo.refreshed', b.entity, jsonb_build_object('day', v_day, 'visits', v_n)); end if;
  perform private.receipt_put(null, p_client_event_id, 'console_refresh_demo', null);
  return v_n;
end;
$$;

revoke all on function private.demo_shift(public.shifts, int, uuid, uuid), private.demo_onward(uuid, date, uuid[]), private.demo_day(uuid, date),
  public.console_refresh_demo(text, text, uuid, text, int) from public, anon, authenticated;
grant execute on function public.console_refresh_demo(text, text, uuid, text, int) to anon;
