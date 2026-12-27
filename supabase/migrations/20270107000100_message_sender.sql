-- The sender of automatic messages (03 section 14, 06 section 5; D-0440, D-0441).
-- A message is taken by one sender only. When that sender stops before it reports, the message returns to
-- the line after 5 minutes. What was in it leaves the row as soon as it is sent, given up or dropped.

-- The database asks the app to send through the add-on pg_net. A copy without the add-on (the plain test
-- database) goes without: there the app's own every-minute job sends.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
end $$;

-- The app names its own address (every minute, in production only). https and a host, nothing else.
create function public.job_address(p_url text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_url, '') !~ '^https://[a-z0-9]([a-z0-9.-]{0,250}[a-z0-9])?$' then perform private.fail('invalid_value'); end if;
  insert into private.app_config (key, value) values ('app_url', p_url)
  on conflict (key) do update set value = excluded.value where private.app_config.value is distinct from excluded.value;
end;
$$;
revoke all on function public.job_address(text) from public, anon, authenticated;
grant execute on function public.job_address(text) to service_role;

-- A message a sender took more than 5 minutes ago and never reported: that sender stopped.
create function private.message_stuck(o public.outbox) returns boolean
language sql stable set search_path = '' as $$
  select o.status = 'sending' and o.updated_at < now() - interval '5 minutes'
$$;
-- How long a message stays true. After that nothing is sent: a late one-time code no longer works, and
-- a place in the line has changed.
create function private.message_life(p_kind text) returns interval
language sql immutable set search_path = '' as $$
  select case p_kind when 'link_code' then interval '10 minutes' when 'places_away' then interval '30 minutes' else interval '24 hours' end
$$;
revoke all on function private.message_stuck(public.outbox), private.message_life(text) from public;

create function private.empty_finished_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('sent', 'failed', 'dropped') then new.payload := '{}'; end if;
  return new;
end;
$$;
revoke all on function private.empty_finished_message() from public;
create trigger outbox_empty_when_finished before update of status on public.outbox
  for each row execute function private.empty_finished_message();

-- Everything one message says, as the sender needs it.
create function private.outbox_message(o public.outbox, p_phone text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_vals jsonb; v_tpl jsonb;
begin
  v_vals := jsonb_build_object(
    'organisation', (select name from public.entities where id = o.entity_id),
    'location', (select name from public.locations where id = o.location_id),
    'time_zone', private.location_tz(o.location_id),
    'position', o.payload ->> 'position', 'code', o.payload ->> 'code');
  if o.booking_id is not null then
    v_vals := v_vals || (select jsonb_build_object('name', pr.name, 'reference', b.reference, 'provider', pv.name,
        'date', b.business_date, 'bracket', s.starts_at, 'bracket_end', s.ends_at)
      from public.bookings b join public.persons pr on pr.id = b.person_id join public.providers pv on pv.id = b.provider_id
      join public.shifts s on s.id = b.shift_id where b.id = o.booking_id);
  end if;
  if o.visit_id is not null then
    v_vals := v_vals || (select jsonb_build_object('name', pr.name,
        'token', private.token_text(v.entity_id, v.token_series, v.token_number, pv.display_prefix),
        'provider', pv.name)
      from public.visits v left join public.persons pr on pr.id = v.person_id left join public.providers pv on pv.id = v.first_provider_id where v.id = o.visit_id);
  end if;
  if o.order_id is not null then
    v_vals := v_vals || (select jsonb_build_object('name', pr.name,
        'token', private.token_text(v.entity_id, v.token_series, v.token_number),
        'counter', (select name from public.counters where id = (o.payload ->> 'counter_id')::uuid))
      from public.pipeline_orders po join public.visits v on v.id = po.visit_id left join public.persons pr on pr.id = v.person_id where po.id = o.order_id);
  end if;
  if o.kind = 'tv_offline' then
    v_vals := v_vals || jsonb_build_object('display', (select name from public.displays where id = (o.payload ->> 'display_id')::uuid));
  end if;
  v_tpl := private.template_for(o.entity_id, o.location_id, o.kind, o.language);
  return jsonb_build_object('id', o.id, 'attempt', o.attempts + 1, 'entity_id', o.entity_id, 'kind', o.kind, 'channel', o.channel, 'language', o.language,
    'to', p_phone, 'values', v_vals, 'body', v_tpl -> 'body', 'provider_template_id', v_tpl -> 'provider_template_id', 'provider_language', v_tpl -> 'provider_language',
    'labels', jsonb_build_object(
      'organisation', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                       where lb.entity_id = o.entity_id and lb.location_id is null and lb.language = 'en'),
      'location', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                   where lb.entity_id = o.entity_id and lb.location_id = o.location_id and lb.language = 'en')));
end;
$$;
revoke all on function private.outbox_message(public.outbox, text) from public;

-- Is it still so? A booking can be cancelled while its message waits for the morning.
create function private.message_still_true(o public.outbox) returns boolean
language sql stable security definer set search_path = '' as $$
  select case o.kind
    when 'booking_confirmation' then exists (select 1 from public.bookings b where b.id = o.booking_id and b.status = 'booked')
    when 'places_away' then not exists (select 1 from public.queue_entries e where e.id = (o.payload ->> 'queue_entry_id')::uuid and (e.closed_at is not null or e.state not in ('waiting', 'moved_back')))
    when 'ready_for_pickup' then exists (select 1 from public.pipeline_orders p where p.id = o.order_id and p.status = 'open')
    when 'token_issued' then o.visit_id is null or exists (select 1 from public.visits v where v.id = o.visit_id and v.status = 'open')
    when 'tv_offline' then exists (select 1 from public.displays d where d.id = (o.payload ->> 'display_id')::uuid and d.deleted_at is null
      and coalesce(d.last_heartbeat_at, d.paired_at) < now() - interval '5 minutes')
    -- To the number it was made for, not to one put there since.
    when 'staff_code' then exists (select 1 from public.users u where u.id = o.user_id and u.phone = o.payload ->> 'phone')
    else true end
$$;
revoke all on function private.message_still_true(public.outbox) from public;

-- When the visitor replied STOP, if that is still their last word.
create function private.stopped_at(p_entity uuid, p_contact uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when not x.given and x.source = 'reply' then x.at end from (
    select c.given, c.source, coalesce(c.confirmed_at, c.created_at) as at from public.consents c
    where c.entity_id = p_entity and c.contact_id = p_contact and private.consent_confirmed(c)
    order by coalesce(c.confirmed_at, c.created_at) desc, c.created_at desc limit 1) x
$$;
-- Why this visitor gets no message: null when they agreed. "stopped" is their own reply, and staff see it as that.
create function private.message_refused(p_entity uuid, p_contact uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when private.has_consent(p_entity, p_contact) then null when private.stopped_at(p_entity, p_contact) is not null then 'stopped' else 'no_consent' end
$$;
revoke all on function private.message_refused(uuid, uuid), private.stopped_at(uuid, uuid) from public;

create or replace function public.outbox_take(p_secret text, p_limit integer default 25)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare o public.outbox; v_out jsonb := '[]'; v_phone text; v_message jsonb; v_why text;
begin
  perform private.check_server_secret(p_secret);
  update public.outbox x set status = case when x.attempts >= 3 then 'failed' else 'pending' end, error = 'sender_stopped'
  where x.id in (select s.id from public.outbox s where private.message_stuck(s) and s.status = 'sending' for update skip locked);
  update public.outbox x set status = 'dropped', error = 'expired'
  where x.id in (select s.id from public.outbox s where s.status = 'pending' and s.created_at < now() - private.message_life(s.kind) for update skip locked);
  -- Somebody waits for a one-time code with the page open: it goes first.
  for o in
    select * from public.outbox where status = 'pending' and send_after <= now()
    order by (kind = 'link_code') desc, send_after limit least(greatest(p_limit, 1), 100)
    for update skip locked
  loop
    v_message := null; v_phone := null;
    begin
      v_phone := coalesce((select phone_e164 from public.contacts where id = o.contact_id), (select phone from public.users where id = o.user_id), o.payload ->> 'phone');
      v_why := case
        when not private.channel_active(o.entity_id, o.channel) then 'no_connection'
        when o.contact_id is not null and o.kind <> 'link_code' and private.message_refused(o.entity_id, o.contact_id) is not null then private.message_refused(o.entity_id, o.contact_id)
        when v_phone is null then 'no_mobile'
        when not private.message_still_true(o) then 'no_longer_true' end;
      if v_why is null then v_message := private.outbox_message(o, v_phone); end if;
    exception when others then
      -- One that cannot be read stops alone; the others go out.
      raise warning 'outbox % unreadable: %', o.id, sqlstate;
      update public.outbox set status = 'failed', error = 'unreadable' where id = o.id;
      continue;
    end;
    if v_why is not null then
      update public.outbox set status = 'dropped', error = v_why where id = o.id;
    else
      update public.outbox set status = 'sending', attempts = attempts + 1 where id = o.id;
      v_out := v_out || v_message;
    end if;
  end loop;
  return v_out;
end;
$function$;

-- p_retry false: the provider will never take this message. p_attempt: which try this answer belongs to. The
-- website of the version before this one gives neither, and both then mean what they meant before.
drop function public.outbox_done(text, uuid, boolean, text, text);
create function public.outbox_done(p_secret text, p_id uuid, p_ok boolean, p_provider_message_id text, p_error text, p_retry boolean default true, p_attempt integer default null)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  perform private.check_server_secret(p_secret);
  if p_ok then
    -- True also when it comes late, after the message went back to the line: it is not sent again.
    update public.outbox set status = 'sent', sent_at = now(), provider_message_id = left(p_provider_message_id, 120), error = null
    where id = p_id and (status = 'sending' or (p_attempt is not null and attempts > 0 and (status = 'pending' or error = 'sender_stopped')));
    return;
  end if;
  update public.outbox set
    status = case when attempts >= 3 or not coalesce(p_retry, true) then 'failed' else 'pending' end,
    error = left(coalesce(p_error, 'unknown'), 200),
    send_after = now() + case attempts when 1 then interval '1 minute' else interval '5 minutes' end
  where id = p_id and status = 'sending' and (p_attempt is null or attempts = p_attempt);
end;
$function$;
revoke all on function public.outbox_done(text, uuid, boolean, text, text, boolean, integer) from public;
grant execute on function public.outbox_done(text, uuid, boolean, text, text, boolean, integer) to anon;

create function private.message_waits() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.outbox where status = 'pending' and send_after <= now())
      or exists (select 1 from public.outbox o where o.status = 'sending' and private.message_stuck(o))
$$;
revoke all on function private.message_waits() from public;

CREATE OR REPLACE FUNCTION private.job_outbox_kick()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_url text; v_token text;
begin
  select value into v_url from private.app_config where key = 'app_url';
  if v_url is null then return; end if;
  -- By name: version 1.0 of the add-on changes the list of arguments.
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'net' and p.proname = 'http_post') then return; end if;
  if not private.message_waits() then return; end if;
  v_token := private.job_kick_token();
  if v_token is null then return; end if;
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 5000)'
    using rtrim(v_url, '/') || '/api/jobs/outbox', jsonb_build_object('Content-Type', 'application/json', 'x-qudesk-job', v_token);
end;
$function$
;

CREATE OR REPLACE FUNCTION private.job_minute()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_due boolean;
begin
  -- Day end: an open visit or a booking after 11:59 pm of its own business day, the earliest it can be due (D-0309).
  begin
    v_due := exists (select 1 from public.visits v join public.locations l on l.id = v.location_id
               where v.status = 'open' and ((v.business_date + time '23:59') at time zone private.location_tz(l.id)) <= now())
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

  -- Outbox: a message due now, or one whose sender stopped (job_outbox_kick also needs the app URL to post to).
  if private.message_waits() then
    perform private.job_minute_task('outbox', 'select private.job_outbox_kick()');
  end if;
  if private.job_must_end() then return; end if;

  -- Idle checkout: every fifth minute, as before.
  if extract(minute from now())::int % 5 = 0
     and exists (select 1 from public.visits v where v.status = 'open') then
    perform private.job_minute_task('idle_checkout', 'select private.job_idle_checkout()');
  end if;
end;
$function$
;
