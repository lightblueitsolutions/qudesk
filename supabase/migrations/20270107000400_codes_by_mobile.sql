-- Codes by SMS and WhatsApp. Staff can get the first sign-in code on a mobile number they have confirmed (#156), and
-- the code before a booking goes by whatever channel works (#107). D-0444. Supabase still makes and checks a
-- staff code; the app only decides which way it travels.

alter table public.message_templates drop constraint message_templates_kind_check, add constraint message_templates_kind_check
  check (kind in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline', 'staff_code'));
alter table public.outbox drop constraint outbox_kind_check, add constraint outbox_kind_check
  check (kind in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline', 'staff_code'));

CREATE OR REPLACE FUNCTION private.template_allowed_fields(p_kind text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_kind
    when 'booking_confirmation' then array['reference', 'organisation', 'location', 'date', 'bracket', 'provider']
    when 'token_issued' then array['organisation', 'location', 'token']
    when 'places_away' then array['organisation', 'location', 'token', 'position']
    when 'ready_for_pickup' then array['organisation', 'location', 'token', 'counter']
    when 'link_code' then array['code', 'organisation']
    when 'staff_code' then array['code', 'organisation']
    when 'tv_offline' then array['organisation', 'location', 'display']
    else array[]::text[]
  end;
$function$
;

CREATE OR REPLACE FUNCTION private.connection_guard(p_entity uuid, p_key text, p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_kind text; v_channel text;
begin
  if p_key = 'messages.channels' and jsonb_typeof(p_value) = 'object' then
    for v_kind, v_channel in select key, value #>> '{}' from jsonb_each(p_value) loop
      if v_kind not in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline', 'staff_code') then
        perform private.fail('invalid_setting');
      end if;
      if v_channel not in ('off', 'sms', 'whatsapp') then perform private.fail('invalid_setting'); end if;
      if v_channel <> 'off' and not private.channel_active(p_entity, v_channel) then perform private.fail('needs_connection', p_key); end if;
    end loop;
  elsif p_key = 'messages.channels' and p_value is not null and jsonb_typeof(p_value) <> 'null'
        and not (jsonb_typeof(p_value) = 'array' and p_value = '["wa_me"]'::jsonb) then
    perform private.fail('invalid_setting');
  end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.save_message_template(p_client_event_id uuid, p_location_id uuid, p_kind text, p_language text, p_body text, p_provider_template_id text, p_provider_language text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('templates.manage'); v_prior jsonb; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_message_template');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is not null then perform private.require_location(p_location_id); end if;
  if p_kind not in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline', 'staff_code')
     or p_language not in ('en', 'ml') then perform private.fail('invalid_value'); end if;
  if p_body is not null and char_length(btrim(p_body)) not between 1 and 1000 then perform private.fail('invalid_value'); end if;
  if p_provider_language !~ '^[a-z]{2,3}(_[A-Z]{2})?$' then perform private.fail('invalid_value', 'provider_language'); end if;
  perform private.check_template_fields(p_kind, p_body);
  insert into public.message_templates (entity_id, location_id, kind, language, body, provider_template_id, provider_language, updated_by)
  values (v_entity, p_location_id, p_kind, p_language, nullif(btrim(coalesce(p_body, '')), ''), nullif(btrim(coalesce(p_provider_template_id, '')), ''), p_provider_language, (select auth.uid()))
  on conflict (entity_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, language)
  do update set body = excluded.body, provider_template_id = excluded.provider_template_id,
    -- Not given: as it was.
    provider_language = coalesce(excluded.provider_language, public.message_templates.provider_language), updated_by = excluded.updated_by
  returning id into v_id;
  perform private.template_recheck(v_id, private.template_text(v_entity, p_location_id, p_kind, p_language,
    nullif(btrim(coalesce(p_body, '')), '')));
  perform private.audit(v_entity, 'templates.saved', 'message_template', v_id::text,
    jsonb_build_object('kind', p_kind, 'language', p_language), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_message_template', jsonb_build_object('id', v_id));
end;
$function$
;

CREATE OR REPLACE FUNCTION private.message_life(p_kind text)
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_kind when 'link_code' then interval '10 minutes' when 'staff_code' then interval '10 minutes' when 'places_away' then interval '30 minutes' else interval '24 hours' end
$function$
;

CREATE OR REPLACE FUNCTION public.outbox_take(p_secret text, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    order by (kind in ('link_code', 'staff_code')) desc, send_after limit least(greatest(p_limit, 1), 100)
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
$function$
;

-- The channel a message goes by. A code for a visitor uses the other connected channel when the chosen one stopped
-- working, or nobody could book any more. A code for staff goes only where the company chose it: email always works.
create function private.send_channel(p_entity uuid, p_kind text) returns text
language sql stable security definer set search_path = '' as $$
  select x.channel from (values (private.setting_value(p_entity, 'messages.channels') ->> p_kind, 0),
      (case when p_kind in ('link_code', 'tv_offline') then 'sms' end, 1), (case when p_kind in ('link_code', 'tv_offline') then 'whatsapp' end, 2)) x(channel, pos)
  where x.channel in ('sms', 'whatsapp') and private.channel_active(p_entity, x.channel) order by x.pos limit 1
$$;
revoke all on function private.send_channel(uuid, text) from public;

CREATE OR REPLACE FUNCTION private.enqueue_message(p_entity uuid, p_location uuid, p_kind text, p_contact uuid, p_user uuid, p_visit uuid, p_booking uuid, p_order uuid, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_channel text; v_id uuid; v_after timestamptz := now(); v_refused text;
begin
  v_channel := private.send_channel(p_entity, p_kind);
  if v_channel is null then return null; end if;
  if p_contact is not null and p_kind <> 'link_code' then
    v_refused := private.message_refused(p_entity, p_contact);
    if v_refused = 'no_consent' then return null; end if;
  end if;
  if p_kind = 'booking_confirmation' and p_location is not null then v_after := private.quiet_until(p_location); end if;
  insert into public.outbox (entity_id, location_id, kind, channel, language, contact_id, user_id, visit_id, booking_id, order_id, payload, send_after, status, error)
  values (p_entity, p_location, p_kind, v_channel, -- The team reads QuDesk in English, and that text is the one looked at for approval.
          case when p_user is null then private.message_language(p_entity) else 'en' end, p_contact, p_user, p_visit, p_booking, p_order,
          case when v_refused is null then coalesce(p_payload, '{}') else '{}' end, v_after, case when v_refused is null then 'pending' else 'dropped' end, v_refused)
  on conflict do nothing
  returning id into v_id;
  return case when v_refused is null then v_id end;
exception when others then
  raise warning 'enqueue_message % failed: %', p_kind, sqlstate;
  return null;
end;
$function$
;

-- ---------------------------------------------------------------- staff codes
-- The number a person proved to be theirs. Another number on the account makes this row count for nothing.
create table private.code_mobiles (
  user_id uuid primary key references public.users (id) on delete cascade,
  phone text not null,
  confirmed_at timestamptz not null default now()
);
alter table private.code_mobiles enable row level security;
create function private.code_mobile_off() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from private.code_mobiles where user_id = new.id;
  return null;
end;
$$;
revoke all on function private.code_mobile_off() from public;
create trigger users_code_mobile_off after update of phone on public.users for each row when (old.phone is distinct from new.phone) execute function private.code_mobile_off();

-- Codes that went by SMS or WhatsApp, as a print only, and the number they went to. Gone after a day.
create table private.mobile_codes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  code_hash text not null,
  phone text not null,
  sent_at timestamptz not null default now()
);
alter table private.mobile_codes enable row level security;
create index mobile_codes_user_idx on private.mobile_codes (user_id, sent_at desc);

alter table private.otp_requests add column by_mobile boolean not null default false;
alter table private.otp_requests drop constraint otp_requests_purpose_check, add constraint otp_requests_purpose_check
  check (purpose in ('sign_in', 'second_factor', 'setup', 'step_up', 'mobile'));

-- The company chose a channel for staff codes, it is connected, and the provider approved the text.
create function private.staff_codes_on(p_entity uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.messaging_connections c
    where c.entity_id = p_entity and c.channel = private.send_channel(p_entity, 'staff_code')
      and (c.provider = 'test' or private.template_for(p_entity, null, 'staff_code', 'en') ->> 'provider_template_id' is not null))
$$;

-- Where the sign-in code of this person can go, or null for the email address.
create function private.code_mobile(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select u.phone from public.users u join private.code_mobiles m on m.user_id = u.id and m.phone = u.phone
  where u.id = p_user and u.status in ('active', 'invited') and private.staff_codes_on(u.entity_id)
$$;

-- The number this code went to by SMS or WhatsApp, or null. Without the code itself the answer is by what was sent since the request.
create function private.code_went_to(o private.otp_requests, p_code text) returns text
language sql stable security definer set search_path = '' as $$
  select m.phone from private.mobile_codes m
  where m.user_id = o.user_id and m.sent_at > now() - interval '15 minutes'
    and case when p_code is null then m.sent_at >= o.created_at else m.code_hash = encode(extensions.digest(o.user_id::text || ':' || p_code, 'sha256'), 'hex') end
  order by m.sent_at desc limit 1
$$;

-- Such a code opens the first step only, while its number is still the confirmed one, and only such a code confirms a
-- number: the one that is on the account now.
create function private.code_fits(o private.otp_requests, p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(case o.purpose
    when 'sign_in' then x.phone is null or x.phone = (select m.phone from private.code_mobiles m where m.user_id = o.user_id)
    when 'mobile' then p_code is not null and x.phone = (select u.phone from public.users u where u.id = o.user_id)
    else x.phone is null end, false)
  from (select private.code_went_to(o, p_code) as phone) x
$$;
revoke all on function private.staff_codes_on(uuid), private.code_mobile(uuid), private.code_fits(private.otp_requests, text), private.code_went_to(private.otp_requests, text) from public;

-- A code by SMS or WhatsApp typed where only an emailed one counts. A mistyped code is not that: it is counted when it is judged.
create function private.code_misplaced(o private.otp_requests, p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select o.purpose not in ('sign_in', 'mobile') and private.code_went_to(o, p_code) is not null
$$;
revoke all on function private.code_misplaced(private.otp_requests, text) from public;

drop function public.auth_otp_request(text, text, text, text);
CREATE OR REPLACE FUNCTION public.auth_otp_request(p_secret text, p_identifier text, p_purpose text, p_ip text, p_by text DEFAULT 'email'::text, p_password_ok boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a record; v_request uuid; v_subject text; v_known boolean; v_recent int;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('ip:' || coalesce(p_ip, '?'), 100, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  v_subject := case when p_purpose = 'sign_in' then private.sign_in_subject(p_identifier) end;
  perform pg_advisory_xact_lock(hashtextextended('otp:' || coalesce(v_subject, lower(p_identifier)), 0));
  select * into a from private.find_account(private.resolve_identifier(p_identifier));
  v_known := a.user_id is not null and a.status not in ('suspended', 'deactivated') and a.entity_status = 'active';
  if v_known then
    perform pg_advisory_xact_lock(hashtextextended('otp:' || a.user_id, 0));
    select count(*) into v_recent from private.otp_requests o where o.user_id = a.user_id and o.purpose = p_purpose and o.created_at > now() - interval '5 minutes';
  end if;

  if v_subject is null then
    -- A step after another proof: the person is known, so the answer can be plain.
    if not v_known then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
    if private.locked_until(a.user_id) is not null then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
    if p_purpose = 'mobile' and not exists (select 1 from public.users u where u.id = a.user_id and u.phone is not null and private.staff_codes_on(u.entity_id)) then
      return jsonb_build_object('ok', false, 'reason', 'no_mobile');
    end if;
    -- An open screen is not enough to make a way in for good.
    if p_purpose = 'mobile' and not coalesce(p_password_ok, false) then return jsonb_build_object('ok', false, 'reason', 'password_first'); end if;
    -- The sign-in service makes one code a minute for a person. The last one went the other way, so "use that one" would be wrong. One that came to the mobile still counts when it is asked for again.
    if (case when p_purpose = 'mobile' then exists (select 1 from private.otp_requests o where o.user_id = a.user_id and o.created_at > now() - interval '1 minute'
          and not (o.by_mobile and exists (select 1 from private.mobile_codes m where m.user_id = o.user_id and m.sent_at > o.created_at - interval '1 minute')))
        else exists (select 1 from private.mobile_codes m where m.user_id = a.user_id and m.sent_at > now() - interval '1 minute') end) then
      return jsonb_build_object('ok', false, 'reason', 'wait');
    end if;
    if v_recent >= 3 then return jsonb_build_object('ok', false, 'reason', 'too_many_codes'); end if;
  else
    -- The first step: whatever is said here is said for every name.
    if (select count(*) from private.otp_requests o where o.subject = v_subject and o.created_at > now() - interval '5 minutes') >= 3 then
      return jsonb_build_object('ok', false, 'reason', 'too_many_codes');
    end if;
    v_known := v_known and v_recent < 3; -- asked for under another name too: nothing more is sent
    -- Somebody past the password waits for an emailed code, and the sign-in service keeps one code for a person. So this one goes
    -- by email too: a stranger who types the name does not take it away from them.
    if exists (select 1 from private.otp_requests o where o.user_id = a.user_id and o.purpose not in ('sign_in', 'mobile') and o.consumed_at is null and o.created_at > now() - interval '10 minutes') then p_by := 'email'; end if;
  end if;

  -- A new code replaces the earlier one of the same step. At the first step that is the same name
  -- typed again: ending the one asked for under another name would tell that both are one person.
  update private.otp_requests set consumed_at = now(), updated_at = now()
    where consumed_at is null and purpose = p_purpose and case when v_subject is null then user_id = a.user_id else subject = v_subject end;
  insert into private.otp_requests (user_id, purpose, subject, by_mobile) values (case when v_known then a.user_id end, p_purpose, v_subject, p_by = 'mobile' and p_purpose in ('sign_in', 'mobile')) returning request into v_request;
  -- Names nobody has fill no list: they go as new ones come.
  delete from private.otp_requests where id in (select o.id from private.otp_requests o where o.user_id is null and o.created_at < now() - interval '1 day' limit 20);
  if not v_known then return jsonb_build_object('ok', true, 'request', v_request); end if;
  return jsonb_build_object('ok', true, 'request', v_request, 'user_id', a.user_id, 'email', a.email, 'kind', a.kind);
end;
$function$
;
revoke all on function public.auth_otp_request(text, text, text, text, text, boolean) from public;
grant execute on function public.auth_otp_request(text, text, text, text, text, boolean) to anon;

-- Supabase made a code for this person and hands it to the app. Says which way it goes; 'email' leaves it to the app.
create function public.auth_code_deliver(p_secret text, p_user_id uuid, p_code text) returns text
language plpgsql security definer set search_path = '' as $$
declare o private.otp_requests; u public.users;
begin
  perform private.check_server_secret(p_secret);
  select * into o from private.otp_requests x where x.user_id = p_user_id and x.consumed_at is null and x.created_at > now() - interval '2 minutes'
    order by x.created_at desc, x.id desc limit 1;
  if o.id is null or not o.by_mobile or coalesce(p_code, '') !~ '^[0-9]{6}$' then return 'email'; end if;
  select * into u from public.users where id = p_user_id;
  if u.phone is null or not private.staff_codes_on(u.entity_id) or (o.purpose = 'sign_in' and private.code_mobile(p_user_id) is null) then return 'email'; end if;
  -- Each one costs the company money.
  if not private.rate_hit('staff_codes_day:' || u.entity_id, 200, interval '24 hours') then return 'email'; end if;
  if private.enqueue_message(u.entity_id, null, 'staff_code', null, p_user_id, null, null, null, jsonb_build_object('code', p_code, 'phone', u.phone)) is null then return 'email'; end if;
  delete from private.mobile_codes where id in (select m.id from private.mobile_codes m where m.sent_at < now() - interval '1 day' limit 50);
  insert into private.mobile_codes (user_id, code_hash, phone) values (p_user_id, encode(extensions.digest(p_user_id::text || ':' || p_code, 'sha256'), 'hex'), u.phone);
  return 'mobile';
end;
$$;
revoke all on function public.auth_code_deliver(text, uuid, text) from public;
grant execute on function public.auth_code_deliver(text, uuid, text) to anon;

drop function public.auth_otp_can_try(text, uuid, uuid);
CREATE OR REPLACE FUNCTION public.auth_otp_can_try(p_secret text, p_user_id uuid, p_request uuid DEFAULT NULL::uuid, p_code text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.check_server_secret(p_secret);
  return exists (select 1 from private.otp_requests o
    where case when p_request is null then o.user_id = p_user_id else o.request = p_request and o.user_id is not distinct from p_user_id end
      and o.consumed_at is null and o.wrong_tries < 3 and o.created_at > now() - interval '10 minutes'
      and (p_code is null or not private.code_misplaced(o, p_code))
      and (o.purpose = 'sign_in' or private.locked_until(p_user_id) is null));
end;
$function$
;
revoke all on function public.auth_otp_can_try(text, uuid, uuid, text) from public;
grant execute on function public.auth_otp_can_try(text, uuid, uuid, text) to anon;

drop function public.auth_otp_result(text, uuid, boolean, text, uuid);
CREATE OR REPLACE FUNCTION public.auth_otp_result(p_secret text, p_user_id uuid, p_success boolean, p_ip text, p_request uuid DEFAULT NULL::uuid, p_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o private.otp_requests; v_tries int; v_entity uuid; v_mobile boolean;
begin
  perform private.check_server_secret(p_secret);
  select * into o from private.otp_requests x
    where case when p_request is null then x.user_id = p_user_id else x.request = p_request and x.user_id is not distinct from p_user_id end
      and x.consumed_at is null order by x.created_at desc limit 1 for update;
  if o.id is null then return jsonb_build_object('ok', false); end if;
  if p_success and p_user_id is null then return jsonb_build_object('ok', false); end if;
  if o.purpose <> 'sign_in' then
    perform pg_advisory_xact_lock(hashtextextended('second_step:' || p_user_id, 0));
    if private.locked_until(p_user_id) is not null then return jsonb_build_object('ok', false); end if;
  end if;
  -- A code that came by SMS or WhatsApp is never the second step, whoever asked for it and wherever.
  -- The right code, but it came by email: that confirms no mobile, and it is no wrong try either.
  if p_success and o.purpose = 'mobile' and not private.code_fits(o, p_code) then return jsonb_build_object('ok', false); end if;
  p_success := p_success and private.code_fits(o, p_code);
  v_mobile := private.code_went_to(o, p_code) is not null;
  select u.entity_id into v_entity from public.users u where u.id = p_user_id;
  if p_success then
    update private.otp_requests set consumed_at = now(), updated_at = now() where id = o.id;
    if o.purpose = 'mobile' then
      insert into private.code_mobiles (user_id, phone) select m.user_id, m.phone from private.mobile_codes m
          where m.user_id = p_user_id and m.code_hash = encode(extensions.digest(p_user_id::text || ':' || p_code, 'sha256'), 'hex') order by m.sent_at desc limit 1
        on conflict (user_id) do update set phone = excluded.phone, confirmed_at = now();
      perform private.audit(v_entity, 'users.mobile_confirmed', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
      return jsonb_build_object('ok', true);
    end if;
    update public.users set last_sign_in_at = now(), status = case when status = 'invited' then 'active' else status end
      where id = p_user_id;
    perform private.audit(v_entity, 'auth.signed_in_code', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
    return jsonb_build_object('ok', true) || jsonb_strip_nulls(jsonb_build_object('by_mobile', nullif(v_mobile, false)));
  end if;
  update private.otp_requests set wrong_tries = wrong_tries + 1, updated_at = now(),
    consumed_at = case when wrong_tries + 1 >= 3 then now() end
    where id = o.id returning wrong_tries into v_tries;
  if p_user_id is not null then
    if o.purpose <> 'sign_in' then
      perform private.second_step_wrong(p_user_id, p_ip, 'code');
    else
      insert into private.login_attempts (user_id, ip, success) values (p_user_id, left(p_ip, 64), false);
      perform private.audit(v_entity, 'auth.sign_in_failed', 'user', p_user_id::text, jsonb_build_object('method', 'code'), null, 'public', null);
    end if;
  end if;
  return jsonb_build_object('ok', false, 'tries_left', greatest(0, 3 - v_tries));
end;
$function$
;
revoke all on function public.auth_otp_result(text, uuid, boolean, text, uuid, text) from public;
grant execute on function public.auth_otp_result(text, uuid, boolean, text, uuid, text) to anon;

-- Does any company use it? Then the sign-in page offers the way, to everybody alike.
create function public.auth_mobile_way(p_secret text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.check_server_secret(p_secret);
  return exists (select 1 from public.messaging_connections c where c.status = 'active' and private.staff_codes_on(c.entity_id));
end;
$$;
revoke all on function public.auth_mobile_way(text) from public;
grant execute on function public.auth_mobile_way(text) to anon;

create function public.my_code_mobile() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); v_uid uuid := (select auth.uid());
begin
  return jsonb_build_object('available', private.staff_codes_on(v_entity), 'phone', (select phone from public.users where id = v_uid), 'confirmed', private.code_mobile(v_uid) is not null);
end;
$$;
revoke all on function public.my_code_mobile() from public;
grant execute on function public.my_code_mobile() to authenticated;

-- A sign-in by such a code is kept apart from one by email: it does not prove the mailbox, so it opens no new password
-- and counts as no emailed second step.
alter table private.app_sessions drop constraint app_sessions_method_check, add constraint app_sessions_method_check check (method in ('password', 'code', 'mobile_code'));
alter table private.sign_ins drop constraint sign_ins_method_check, add constraint sign_ins_method_check check (method in ('password', 'code', 'mobile_code'));
CREATE OR REPLACE FUNCTION private.mailbox_only(p_session uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from private.app_sessions s where s.id = p_session and s.method in ('code', 'mobile_code') and coalesce(s.second_step_by, '') not in ('app', 'backup'))
$function$
;

CREATE OR REPLACE FUNCTION public.password_change_needs()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s private.app_sessions;
begin
  if not private.session_allowed() or (select auth.jwt()) ->> 'client_id' is not null then return 'sign_in'; end if;
  select * into s from private.app_sessions where id = ((select auth.jwt()) ->> 'session_id')::uuid;
  if private.must_set_password() then
    return case when s.created_at <= now() - interval '1 hour' then 'sign_in'
      -- A code by SMS or WhatsApp proves no mailbox: whoever holds the phone does not choose the password.
      when s.method = 'mobile_code' then 'current' else 'nothing' end;
  end if;
  if private.second_step_due(s.user_id, s.id) then return 'sign_in'; end if;
  return case when s.method = 'code' and s.created_at > now() - interval '15 minutes' then 'nothing' else 'current' end;
end;
$function$
;

-- The number goes with the password, with a two-factor reset, and with a change of the number itself.
CREATE OR REPLACE FUNCTION private.apply_password_hash(p_user uuid, p_hash text, p_keep_session uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_hash is null or p_hash !~ '^\$2[aby]\$(1[0-4]|0[4-9])\$[./A-Za-z0-9]{53}$' then perform private.fail('invalid_password'); end if;
  delete from private.no_password_yet where user_id = p_user;
  -- Whoever got in and confirmed a mobile of their own is out again.
  -- The requests first: a code that is judged right now is waited for, and what it confirmed goes too.
  update private.otp_requests set consumed_at = now(), updated_at = now() where user_id = p_user and consumed_at is null;
  delete from private.code_mobiles where user_id = p_user;
  perform private.ai_end_for_super_admin(p_user);
  if exists (select 1 from auth.users where id = p_user) then
    update auth.users set encrypted_password = p_hash where id = p_user;
    delete from auth.sessions where user_id = p_user and id is distinct from p_keep_session;
    update private.app_sessions set revoked_at = now(), revoked_reason = 'password', revoked_by = (select auth.uid()), updated_at = now()
      where user_id = p_user and revoked_at is null and id is distinct from p_keep_session;
  else
    update private.auth_provisioning set password_hash = p_hash, done_at = null, attempts = 0, last_error = null, updated_at = now()
      where user_id = p_user;
    if not found then perform private.fail('not_found'); end if;
  end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.reset_user_two_factor(p_client_event_id uuid, p_user_id uuid, p_identity_checked boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid; v_prior jsonb;
begin
  v_entity := private.require_permission('users.reset_2fa');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reset_user_two_factor');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  -- One's own would let an open screen take the second step away.
  if p_user_id = (select auth.uid()) then perform private.fail('two_factor_not_own'); end if;
  if not coalesce(p_identity_checked, false) then perform private.fail('identity_not_checked'); end if;
  delete from private.user_totp where user_id = p_user_id;
  delete from private.backup_codes where user_id = p_user_id;
  delete from private.two_factor_email where user_id = p_user_id;
  delete from private.two_factor_grace where user_id = p_user_id;
  delete from private.trusted_devices where user_id = p_user_id;
  -- The requests first: a code that is judged right now is waited for, and what it confirmed goes too.
  update private.otp_requests set consumed_at = now(), updated_at = now() where user_id = p_user_id and consumed_at is null;
  delete from private.code_mobiles where user_id = p_user_id;
  perform private.end_sessions(array(select s.id from private.app_sessions s where s.user_id = p_user_id and s.revoked_at is null), 'admin', (select auth.uid()));
  perform private.ai_end_where(v_entity, p_user_id, null, 'two_factor_reset', (select auth.uid()));
  perform private.audit(v_entity, 'users.two_factor_reset', 'user', p_user_id::text, jsonb_build_object('identity_checked', true));
  perform private.notify(v_entity, array[p_user_id], 'users.two_factor_reset',
    jsonb_build_object('text', 'Your two-factor sign-in was reset by an administrator. You set it up again when you sign in.'), '/profile');
  return private.receipt_put(v_entity, p_client_event_id, 'reset_user_two_factor', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'reset_user_two_factor', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.auth_record_sign_in(p_secret text, p_user_id uuid, p_method text, p_ip text, p_user_agent text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.check_server_secret(p_secret);
  if p_user_id is null or p_method not in ('password', 'code', 'mobile_code') then return; end if;
  if not exists (select 1 from public.users u where u.id = p_user_id) then return; end if;
  if p_method = 'password' then delete from private.no_password_yet where user_id = p_user_id; end if;
  insert into private.sign_ins (user_id, method, ip, user_agent) values (p_user_id, p_method, left(p_ip, 64), left(p_user_agent, 300));
  delete from private.sign_ins s where s.user_id = p_user_id
    and s.id < (select x.id from private.sign_ins x where x.user_id = p_user_id order by x.id desc offset 49 limit 1);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.auth_second_step_done(p_secret text, p_session uuid, p_user uuid, p_by text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_done boolean;
begin
  perform private.check_server_secret(p_secret);
  if p_by is null or p_by not in ('app', 'email', 'backup') then perform private.fail('invalid_setting'); end if;
  if p_by = 'email' and private.mailbox_only(p_session) then perform private.fail('password_first'); end if;
  -- Passed another way: nobody waits for the emailed code any more, so it no longer holds back codes to the mobile.
  update private.otp_requests set consumed_at = now(), updated_at = now() where user_id = p_user and purpose = 'second_factor' and consumed_at is null
    and exists (select 1 from private.app_sessions x where x.id = p_session and x.user_id = p_user and x.revoked_at is null);
  -- After an emailed code as the first step, the app or backup code stays on record as what proved the second.
  update private.app_sessions set second_step_at = now(), second_step_by = case when p_by = 'email' and method in ('code', 'mobile_code') then second_step_by else p_by end, updated_at = now()
    where id = p_session and user_id = p_user and revoked_at is null;
  v_done := found;
  if v_done then
    if p_by = 'email' then insert into private.two_factor_email (user_id) values (p_user) on conflict (user_id) do nothing; end if;
    perform private.audit((select entity_id from public.users where id = p_user), 'auth.second_step_passed', 'user', p_user::text,
      jsonb_build_object('method', p_by), null, null, p_user);
  end if;
  return v_done;
end;
$function$
;
