-- Notices to the team (M9: #91, #142, #194, #215, P21; D-0445 to D-0447). The dispatcher stays private.notify: always in
-- the app, and by email, SMS or WhatsApp where the organisation switched that on. Security notices are always emailed too.

-- lib/notifications/events.ts holds the whole list; a test keeps the two alike.
create function private.notice_is_security(p_kind text) returns boolean
language sql immutable set search_path = '' as $$
  select p_kind like 'security.%' or p_kind in ('users.two_factor_required', 'users.two_factor_reset')
$$;

-- Is this way switched on for notices, and does it work?
create function private.notice_channel(p_entity uuid, p_channel text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.setting_value(p_entity, 'notifications.channels') -> p_channel = 'true'::jsonb, false)
     and (p_channel = 'email' or private.channel_active(p_entity, p_channel))
$$;

-- The email of a notice. The notice itself holds the text, so this goes when the notice goes.
create table private.notice_mails (
  notification_id uuid primary key references public.notifications (id) on delete cascade,
  tries int not null default 0,
  taken_at timestamptz,
  sent_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now()
);
create index notice_mails_due_idx on private.notice_mails (created_at) where sent_at is null and failed_at is null;
alter table private.notice_mails enable row level security;

CREATE OR REPLACE FUNCTION private.notify(p_entity uuid, p_user_ids uuid[], p_kind text, p_body jsonb, p_link text DEFAULT NULL::text, p_location uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_user uuid; v_email text; v_id uuid; v_mail boolean := private.notice_is_security(p_kind) or private.notice_channel(p_entity, 'email');
begin
  for v_user, v_email in
    select u.id, u.email from public.users u
    where u.id = any (p_user_ids) and u.entity_id = p_entity and u.status = 'active'
  loop
    begin
      insert into public.notifications (entity_id, user_id, location_id, kind, body, link)
      values (p_entity, v_user, p_location, p_kind, private.audit_scrub(p_body), p_link)
      returning id into v_id;
      if v_mail and not private.gets_no_mail(v_email) then insert into private.notice_mails (notification_id) values (v_id); end if;
      perform realtime.send(jsonb_build_object('kind', 'notification'), 'notification', 'user:' || v_user::text, true);
    exception when others then
      raise warning 'notify failed for kind %: %', p_kind, sqlstate;
    end;
  end loop;
end;
$function$
;


-- The every-minute job of the app sends them: twice at most, and none that is older than a day. The app gives the email
-- company the id of the notice, so a mail whose sender stopped half way still goes out once.
create function public.job_notice_mails() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  with due as (
    select m.notification_id from private.notice_mails m join public.notifications n on n.id = m.notification_id join public.users u on u.id = n.user_id
    where m.sent_at is null and m.failed_at is null and m.tries < 3 and (m.taken_at is null or m.taken_at < now() - interval '5 minutes')
      and n.created_at > now() - interval '1 day' and u.status = 'active'
    order by private.notice_is_security(n.kind) desc, m.created_at limit 20 for update of m skip locked
  ), taken as (
    update private.notice_mails m set taken_at = now(), tries = m.tries + 1 from due where m.notification_id = due.notification_id returning m.notification_id
  )
  select jsonb_agg(jsonb_build_object('id', n.id, 'to', u.email, 'kind', n.kind, 'text', n.body ->> 'text', 'link', n.link, 'at', n.created_at,
      'zone', e.default_time_zone, 'organisation', e.name) order by private.notice_is_security(n.kind) desc, n.created_at) into v
    from taken t join public.notifications n on n.id = t.notification_id join public.users u on u.id = n.user_id join public.entities e on e.id = n.entity_id;
  return coalesce(v, '[]'::jsonb);
end;
$$;
create function public.job_notice_mails_done(p_sent uuid[], p_failed uuid[]) returns void
language sql security definer set search_path = '' as $$
  update private.notice_mails set sent_at = case when notification_id = any (p_sent) then now() end,
      failed_at = case when notification_id = any (p_failed) and tries >= 2 then now() end, taken_at = null
    where notification_id = any (coalesce(p_sent, '{}') || coalesce(p_failed, '{}')) and sent_at is null
$$;

-- Every email to staff that went out, as a moment only (P21).
create table private.staff_emails (id bigint generated always as identity primary key, sent_at timestamptz not null default now());
create index staff_emails_at_idx on private.staff_emails (sent_at);
alter table private.staff_emails enable row level security;
create function public.staff_email_sent(p_secret text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_server_secret(p_secret);
  insert into private.staff_emails default values;
  delete from private.staff_emails where sent_at < now() - interval '8 days';
end;
$$;

-- The browsers and computers a person signed in on, as a print only.
create table private.known_devices (
  user_id uuid not null references public.users (id) on delete cascade,
  device_hash text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, device_hash)
);
alter table private.known_devices enable row level security;

revoke all on function private.notice_is_security(text), private.notice_channel(uuid, text), public.job_notice_mails(), public.job_notice_mails_done(uuid[], uuid[]), public.staff_email_sent(text) from public, anon, authenticated;
grant execute on function public.job_notice_mails(), public.job_notice_mails_done(uuid[], uuid[]) to service_role;
grant execute on function public.staff_email_sent(text) to anon;

-- Channels for notices: only email, SMS and WhatsApp, on or off, and none without a connected account. The notice of a TV
-- is no longer one of the messages to visitors.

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
      if v_kind not in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'staff_code') then
        perform private.fail('invalid_setting');
      end if;
      if v_channel not in ('off', 'sms', 'whatsapp') then perform private.fail('invalid_setting'); end if;
      if v_channel <> 'off' and not private.channel_active(p_entity, v_channel) then perform private.fail('needs_connection', p_key); end if;
    end loop;
  elsif p_key = 'notifications.channels' and p_value is not null and jsonb_typeof(p_value) <> 'null' then
    if jsonb_typeof(p_value) <> 'object' then perform private.fail('invalid_setting'); end if;
    for v_kind, v_channel in select key, value::text from jsonb_each(p_value) loop
      if v_kind not in ('email', 'sms', 'whatsapp') or v_channel not in ('true', 'false') then perform private.fail('invalid_setting'); end if;
      if v_channel = 'true' and v_kind <> 'email' and not private.channel_active(p_entity, v_kind) then perform private.fail('needs_connection', p_key); end if;
    end loop;
  elsif p_key = 'messages.channels' and p_value is not null and jsonb_typeof(p_value) <> 'null'
        and not (jsonb_typeof(p_value) = 'array' and p_value = '["wa_me"]'::jsonb) then
    perform private.fail('invalid_setting');
  end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.send_channel(p_entity uuid, p_kind text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.channel from (values (private.setting_value(p_entity, 'messages.channels') ->> p_kind, 0),
      (case when p_kind = 'link_code' then 'sms' end, 1), (case when p_kind = 'link_code' then 'whatsapp' end, 2)) x(channel, pos)
  where x.channel in ('sms', 'whatsapp') and private.channel_active(p_entity, x.channel) order by x.pos limit 1
$function$
;

CREATE OR REPLACE FUNCTION private.job_display_health()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '10s'
AS $function$
declare d public.displays; v_n int := 0; v_user uuid; v_channel text;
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
      for v_user, v_channel in
        select u.id, ch from unnest(array['sms', 'whatsapp']) ch cross join public.users u join public.roles r on r.id = u.role_id and r.deleted_at is null
        where private.notice_channel(d.entity_id, ch) and u.entity_id = d.entity_id and u.status = 'active' and u.phone is not null
          and (r.tier = 1 or exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_key = 'displays.manage'))
          and (r.tier = 1 or exists (select 1 from public.user_locations ul where ul.user_id = u.id and ul.location_id = d.location_id))
      loop
        insert into public.outbox (entity_id, location_id, kind, channel, language, user_id, payload)
          values (d.entity_id, d.location_id, 'tv_offline', v_channel, 'en', v_user, jsonb_build_object('display_id', d.id));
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
$function$
;


-- Notices end after 90 days, and a device not used for 400.

CREATE OR REPLACE FUNCTION private.job_retention()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '10s'
AS $function$
declare e record; c record; v_from timestamptz; v_removed int := 0; v_purged int := 0;
begin
  <<organisations>>
  for e in select id from public.entities where not private.job_item_resting('retention', id::text, interval '12 hours') loop
    exit when private.job_must_end();
    begin
      v_from := now() - make_interval(years => coalesce((private.setting_value(e.id, 'privacy.retention_years') #>> '{}')::int, 3));
      for c in
        select k.id, true as has_mobile from public.contacts k
        where k.entity_id = e.id and k.identity_removed_at is null and k.created_at < v_from
          and not exists (select 1 from public.persons p join public.bookings b on b.person_id = p.id
                          where p.contact_id = k.id and (b.created_at >= v_from or b.business_date >= v_from::date))
          and not exists (select 1 from public.persons p join public.visits v on v.person_id = p.id where p.contact_id = k.id and v.checked_in_at >= v_from)
          and not exists (select 1 from public.consents s where s.contact_id = k.id and s.created_at >= v_from)
          and not private.job_item_resting('retention', k.id::text, interval '12 hours')
        union all
        select p.id, false from public.persons p
        where p.entity_id = e.id and p.contact_id is null and p.name is not null and p.identity_removed_at is null and p.created_at < v_from
          and not exists (select 1 from public.bookings b where b.person_id = p.id and (b.created_at >= v_from or b.business_date >= v_from::date))
          and not exists (select 1 from public.visits v where v.person_id = p.id and v.checked_in_at >= v_from)
          and not private.job_item_resting('retention', p.id::text, interval '12 hours')
        limit 5000
      loop
        exit organisations when private.job_must_end();
        if v_removed >= 200 then
          insert into private.jobs_unfinished (job) values ('retention') on conflict (job) do nothing;
          exit organisations;
        end if;
        begin
          if (c.has_mobile and private.remove_identity(e.id, c.id, 'retention')) or (not c.has_mobile and private.remove_person(e.id, c.id, 'retention')) then
            v_removed := v_removed + 1;
          end if;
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
    -- What staff typed to the waiting area can name a visitor.
    delete from public.provider_messages where created_at < now() - interval '90 days';
    delete from public.notifications where expires_at < now();
    delete from private.known_devices where last_seen_at < now() - interval '400 days';
    perform private.job_item_done('retention', 'old_messages');
  exception when query_canceled or others then
    perform private.job_item_failed('retention', 'old_messages', null, sqlstate, sqlerrm, interval '50 hours');
  end;
  return jsonb_build_object('removed', v_removed, 'outbox_purged', v_purged);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.job_watch(p_signin_ok boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j record; h record; d record; v_stopped boolean; v_ids bigint[];
begin
  -- Two runs at once would hand out the same alarm twice.
  perform pg_advisory_xact_lock(hashtextextended('qd_job_watch', 0));
  -- Read from outside by the nightly backup job, which fails when this stopped (scripts/backup).
  perform private.beat('app_watch', interval '10 minutes');
  -- The sign-in page answered just now. Its first look starts the clock.
  if p_signin_ok or not exists (select 1 from private.heartbeats where name = 'sign_in_page') then
    perform private.beat('sign_in_page', interval '5 minutes');
  end if;

  -- The scheduler: each job's latest run, and whether that run failed.
  if to_regclass('cron.job_run_details') is not null then
    for j in execute
      'select c.jobname, c.schedule, r.status, r.start_time from cron.job c
       left join lateral (select x.status, x.start_time from cron.job_run_details x where x.jobid = c.jobid order by x.runid desc limit 1) r on true
       where c.jobname like ''qudesk-%'''
    loop
      insert into private.heartbeats (name, at, max_gap) values ('cron:' || j.jobname, coalesce(j.start_time, now()), private.cron_gap(j.schedule))
      on conflict (name) do update set at = greatest(private.heartbeats.at, coalesce(j.start_time, private.heartbeats.at)), max_gap = excluded.max_gap;
      perform private.alarm_while(j.status = 'failed', 'job', j.jobname, jsonb_build_object('job', j.jobname));
    end loop;
  end if;

  -- When the scheduler itself stopped, its every-minute job is late first, and that one alarm speaks for all.
  v_stopped := exists (select 1 from private.heartbeats where name = 'cron:qudesk-minute' and at < now() - max_gap);
  for h in select name, at, at < now() - max_gap as late from private.heartbeats loop
    continue when v_stopped and h.name like 'cron:%' and h.name <> 'cron:qudesk-minute';
    perform private.alarm_while(h.late, 'late', h.name, jsonb_build_object('last', h.at));
  end loop;

  -- Messages: waiting to be sent, or taken by the sender and never finished. The alarm ends after
  -- a day in any case, so that an old message does not keep the next fault silent.
  perform private.alarm_while(m.waiting > 0, 'messages_waiting', 'pending', jsonb_build_object('count', m.waiting)),
          private.alarm_while(m.stuck > 0, 'messages_waiting', 'sending', jsonb_build_object('count', m.stuck))
  from (select (select count(*) from public.outbox o where o.status = 'pending' and o.send_after between now() - interval '24 hours' and now() - interval '10 minutes') as waiting,
               (select count(*) from public.outbox o where o.status = 'sending' and o.updated_at between now() - interval '24 hours' and now() - interval '10 minutes') as stuck) m;

  -- Emails to staff in the last 24 hours (P21).
  perform private.alarm_while(m.n >= 50, 'staff_emails', 'day', jsonb_build_object('count', m.n))
  from (select count(*) as n from private.staff_emails where sent_at > now() - interval '24 hours') m;

  -- New staff whose sign-in is not ready: one alarm for each person, by their id.
  for d in select user_id from private.auth_provisioning where done_at is null and created_at < now() - interval '10 minutes' order by created_at limit 200 loop
    perform private.alarm_while(true, 'staff_waiting', d.user_id::text);
  end loop;
  update private.alarms a set cleared_at = now() where a.kind = 'staff_waiting' and a.cleared_at is null
    and not exists (select 1 from private.auth_provisioning p where p.user_id::text = a.key and p.done_at is null);

  for d in select name, due_on, due_on - current_date as days from private.deadlines loop
    perform private.alarm_while(d.days between 8 and 30, 'deadline', d.name || ':30', jsonb_build_object('name', d.name, 'due', d.due_on));
    perform private.alarm_while(d.days <= 7, 'deadline', d.name || ':7', jsonb_build_object('name', d.name, 'due', d.due_on));
  end loop;

  update private.alarms set cleared_at = now() where cleared_at is null and last_at < now() - quiet;

  -- What to email now. When one job skips many records, that is one email: further records of
  -- the same job wait until 6 hours after its last email and then come together. New staff who
  -- wait for their sign-in: the same, with 1 hour.
  select array_agg(a.id) into v_ids from private.alarms a
  where a.cleared_at is null and a.emailed_at is null
    and (a.given_at is null or a.given_at < now() - interval '5 minutes')
    and not (a.kind = 'job_item' and (
      ((a.detail ->> 'wait')::boolean and a.times < 2)
      or exists (select 1 from private.alarms e where e.kind = 'job_item' and e.detail ->> 'job' = a.detail ->> 'job' and e.emailed_at > now() - interval '6 hours')))
    and not (a.kind = 'staff_waiting' and exists (select 1 from private.alarms e where e.kind = 'staff_waiting' and e.emailed_at > now() - interval '1 hour'));
  update private.alarms set given_at = now() where id = any (v_ids);

  return coalesce((select jsonb_agg(to_jsonb(g) order by g.id) from (
    select min(x.id) as id, array_agg(x.id order by x.id) as ids, x.kind, x.what as key, count(*)::int as count, min(x.first_at) as first_at,
      (array_agg(x.detail order by x.id))[1] as detail,
      (select jsonb_agg(distinct o) from unnest((array_agg(x.detail -> 'organisation' order by x.id) filter (where x.detail ->> 'organisation' is not null))[1:200]) o) as organisations
    from (select a.*, case a.kind when 'job_item' then a.detail ->> 'job' when 'staff_waiting' then 'all' when 'audit_broken' then split_part(a.key, ':', 1) else a.key end as what
          from private.alarms a where a.id = any (v_ids)) x
    group by x.kind, x.what) g), '[]'::jsonb);
end;
$function$
;


-- The three security notices of the standard (§11.3): password changed, new device, two-factor sign-in changed.

CREATE OR REPLACE FUNCTION public.password_save(p_secret text, p_password_hash text, p_current_ok boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_needs text;
  v_code_at timestamptz;
  v_new boolean := (select status = 'invited' from public.users where id = (select auth.uid()));
begin
  perform private.check_server_secret(p_secret);
  if v_uid is null then perform private.fail('not_signed_in'); end if;
  v_needs := public.password_change_needs();
  if v_needs = 'sign_in' then perform private.fail('session_ended'); end if;
  -- Signed in with an emailed code, and now the password: that is both steps, given when the code was.
  select s.created_at into v_code_at from private.app_sessions s
    where s.id = ((select auth.jwt()) ->> 'session_id')::uuid and s.method = 'code' and s.second_step_at is null and private.must_set_password();
  if v_needs = 'current' and not coalesce(p_current_ok, false) then perform private.fail('current_password_needed'); end if;
  perform private.apply_password_hash(v_uid, p_password_hash, ((select auth.jwt()) ->> 'session_id')::uuid);
  update public.users set force_password_reset = false, status = case when status = 'invited' then 'active' else status end
    where id = v_uid;
  -- Whoever just chose the password stands where a sign-in with it stands.
  if v_code_at is not null then
    update private.app_sessions set method = 'password', updated_at = now() where id = ((select auth.jwt()) ->> 'session_id')::uuid;
  end if;
  if v_code_at is not null and 'email' = any (private.two_factor_methods(v_uid)) then
    update private.app_sessions set second_step_at = v_code_at, second_step_by = 'email', updated_at = now() where id = ((select auth.jwt()) ->> 'session_id')::uuid;
    insert into private.two_factor_email (user_id) values (v_uid) on conflict (user_id) do nothing;
  end if;
  delete from private.trusted_devices where user_id = v_uid;
  perform private.audit((select entity_id from public.users where id = v_uid), 'auth.password_changed', 'user', v_uid::text);
  if not v_new then
    perform private.notify((select entity_id from public.users where id = v_uid), array[v_uid], 'security.password_changed', jsonb_build_object('text', 'Your password was changed.'), '/profile');
  end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_user_password(p_client_event_id uuid, p_user_id uuid, p_password_hash text, p_force_reset boolean DEFAULT true, p_secret text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid; v_prior jsonb; u public.users; v_force boolean := coalesce(p_force_reset, true);
begin
  v_entity := private.require_permission('users.manage');
  perform private.check_server_secret(p_secret);
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_password');
  if v_prior is not null then return v_prior; end if;
  if p_user_id = (select auth.uid()) then perform private.fail('own_password'); end if;
  -- v6.1 §5.2: behaviour limits on the person setting the password.
  if private.has_limit('users.no_admin_set_password') then perform private.fail('forbidden'); end if;
  if not v_force and private.has_limit('users.no_skip_forced_change') then perform private.fail('forbidden'); end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  perform private.apply_password_hash(p_user_id, p_password_hash);
  update public.users set force_password_reset = v_force,
    status = case when status = 'invited' and not v_force then 'active' else status end
    where id = p_user_id;
  perform private.audit(v_entity, 'users.password_set_by_admin', 'user', p_user_id::text, jsonb_build_object('force_reset', v_force));
  if u.status <> 'invited' then
    perform private.notify(v_entity, array[p_user_id], 'security.password_changed', jsonb_build_object('text', 'An administrator set a new password for you.'), '/profile');
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_password', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'set_user_password', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.auth_totp_enrol(p_secret text, p_user_id uuid, p_secret_enc text, p_step bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid;
begin
  perform private.check_server_secret(p_secret);
  if exists (select 1 from private.user_totp where user_id = p_user_id and confirmed_at is not null) then
    perform private.fail('already_set_up');
  end if;
  insert into private.user_totp (user_id, secret_enc, confirmed_at, last_step) values (p_user_id, p_secret_enc, now(), p_step)
  on conflict (user_id) do update set secret_enc = excluded.secret_enc, confirmed_at = now(), last_step = excluded.last_step;
  select entity_id into v_entity from public.users where id = p_user_id;
  perform private.audit(v_entity, 'auth.two_factor_app_set_up', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
  perform private.notify(v_entity, array[p_user_id], 'security.two_factor_changed', jsonb_build_object('text', 'An authenticator app was set up for your sign-in.'), '/profile');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.auth_authenticator_save(p_secret text, p_session uuid, p_user uuid, p_secret_enc text, p_step bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid; v_email text; v_methods text[];
begin
  perform private.check_server_secret(p_secret);
  select u.entity_id, u.email into v_entity, v_email from public.users u join private.app_sessions s on s.user_id = u.id
    where u.id = p_user and u.status = 'active' and not u.force_password_reset and s.id = p_session and s.revoked_at is null
      and private.sign_in_counts(p_user, s.sign_in_complete, s.created_at);
  if v_entity is null then perform private.fail('session_ended'); end if;
  v_methods := private.two_factor_methods(p_user);
  if not ('app' = any (v_methods)) then perform private.fail('two_factor_method_off'); end if;
  if char_length(coalesce(p_secret_enc, '')) not between 20 and 400 then perform private.fail('invalid_setting'); end if;
  if private.mailbox_only(p_session) then perform private.fail('password_first'); end if;
  if (exists (select 1 from private.user_totp t where t.user_id = p_user and t.confirmed_at is not null)
      or ('email' = any (v_methods) and not private.gets_no_mail(v_email)))
     and not private.second_step_fresh(p_user, p_session) then
    perform private.fail('second_step_needed');
  end if;
  insert into private.user_totp (user_id, secret_enc, confirmed_at, last_step) values (p_user, p_secret_enc, now(), coalesce(p_step, 0))
  on conflict (user_id) do update set secret_enc = excluded.secret_enc, confirmed_at = now(), last_step = excluded.last_step;
  delete from private.trusted_devices where user_id = p_user;
  perform private.audit(v_entity, 'auth.two_factor_app_set_up', 'user', p_user::text, '{}'::jsonb, null, null, p_user);
  perform private.notify(v_entity, array[p_user], 'security.two_factor_changed', jsonb_build_object('text', 'An authenticator app was set up for your sign-in.'), '/profile');
  update private.app_sessions set second_step_at = now(), second_step_by = 'app', updated_at = now() where id = p_session;
  return jsonb_build_object('ok', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_my_two_factor(p_client_event_id uuid, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_entity uuid := private.require_entity(); v_prior jsonb; s jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_my_two_factor');
  if v_prior is not null then return v_prior; end if;
  s := private.two_factor_state(v_uid);
  if p_on and not (s ->> 'may_turn_on')::boolean then perform private.fail('two_factor_role_decides'); end if;
  if not p_on and not (s ->> 'may_turn_off')::boolean then perform private.fail('two_factor_locked'); end if;
  if p_on and not (s -> 'methods' ? 'email') and not (s ->> 'has_app')::boolean then perform private.fail('two_factor_needs_app'); end if;
  if p_on and not (s ->> 'set_up')::boolean then perform private.fail('two_factor_set_up_first'); end if;
  update public.users set two_factor_on = p_on where id = v_uid;
  delete from private.trusted_devices where user_id = v_uid;
  perform private.audit(v_entity, 'users.two_factor_changed', 'user', v_uid::text, jsonb_build_object('on', p_on, 'by', 'self'));
  perform private.notify(v_entity, array[v_uid], 'security.two_factor_changed', jsonb_build_object('text', case when p_on then 'You switched two-factor sign-in on.' else 'You switched two-factor sign-in off.' end), '/profile');
  return private.receipt_put(v_entity, p_client_event_id, 'set_my_two_factor', jsonb_build_object('ok', true));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_user_two_factor(p_client_event_id uuid, p_user_id uuid, p_on boolean, p_locked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid; v_prior jsonb; u public.users; v_was boolean;
begin
  v_entity := private.require_permission('users.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_two_factor');
  if v_prior is not null then return v_prior; end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if u.two_factor_on = coalesce(p_on, false) and u.two_factor_locked = coalesce(p_locked, false) then
    return private.receipt_put(v_entity, p_client_event_id, 'set_user_two_factor', jsonb_build_object('ok', true));
  end if;
  if p_user_id = (select auth.uid()) and coalesce(p_on, false) and not u.two_factor_on
     and not private.two_factor_set_up(p_user_id, private.two_factor_methods(p_user_id)) then
    perform private.fail('two_factor_set_up_first');
  end if;
  v_was := private.two_factor_demanded(p_user_id);
  update public.users set two_factor_on = coalesce(p_on, false), two_factor_locked = coalesce(p_locked, false) where id = p_user_id;
  if not coalesce(p_on, false) then delete from private.trusted_devices where user_id = p_user_id; end if;
  perform private.audit(v_entity, 'users.two_factor_changed', 'user', p_user_id::text,
    jsonb_build_object('on', coalesce(p_on, false), 'locked', coalesce(p_locked, false), 'before_on', u.two_factor_on, 'before_locked', u.two_factor_locked));
  if not v_was and private.two_factor_demanded(p_user_id) then
    perform private.notify_two_factor_required(v_entity, array[p_user_id], null);
  elsif u.two_factor_on <> coalesce(p_on, false) then
    perform private.notify(v_entity, array[p_user_id], 'security.two_factor_changed', jsonb_build_object('text', 'Two-factor sign-in was switched ' || case when p_on then 'on' else 'off' end || ' for you by an administrator.'), '/profile');
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_two_factor', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'set_user_two_factor', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.new_my_backup_codes(p_client_event_id uuid, p_hashes text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_entity uuid := private.require_entity(); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'new_my_backup_codes');
  if v_prior is not null then return v_prior; end if;
  if not coalesce((private.two_factor_state(v_uid) ->> 'backup_codes')::boolean, false) then perform private.fail('forbidden'); end if;
  perform private.require_fresh_second_step();
  if cardinality(p_hashes) <> 10 or exists (select 1 from unnest(p_hashes) h where h !~ '^[0-9a-f]{64}$') then
    perform private.fail('invalid_setting');
  end if;
  delete from private.backup_codes where user_id = v_uid;
  insert into private.backup_codes (user_id, code_hash) select v_uid, h from unnest(p_hashes) h;
  perform private.audit(v_entity, 'auth.backup_codes_created', 'user', v_uid::text, '{}'::jsonb);
  perform private.notify(v_entity, array[v_uid], 'security.two_factor_changed', jsonb_build_object('text', 'New backup codes were made for your sign-in. The old ones no longer work.'), '/profile');
  return private.receipt_put(v_entity, p_client_event_id, 'new_my_backup_codes', jsonb_build_object('ok', true));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.auth_backup_code_use(p_secret text, p_user_id uuid, p_code_hash text, p_ip text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid;
begin
  perform private.check_server_secret(p_secret);
  perform pg_advisory_xact_lock(hashtextextended('second_step:' || p_user_id, 0));
  if private.locked_until(p_user_id) is not null then return false; end if;
  if coalesce((private.two_factor_state(p_user_id) ->> 'backup_codes')::boolean, false) then
    update private.backup_codes set used_at = now(), updated_at = now()
    where id = (select b.id from private.backup_codes b where b.user_id = p_user_id and b.code_hash = p_code_hash and b.used_at is null limit 1)
      and used_at is null
    returning id into v_id;
  end if;
  if v_id is null then
    perform private.second_step_wrong(p_user_id, p_ip, 'backup_code');
    return false;
  end if;
  perform private.audit((select entity_id from public.users where id = p_user_id), 'auth.backup_code_used', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
  perform private.notify((select entity_id from public.users where id = p_user_id), array[p_user_id], 'security.backup_code_used', jsonb_build_object('text', 'A backup code was used to sign in.'), '/profile');
  return true;
end;
$function$
;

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
      perform private.notify(v_entity, array[p_user_id], 'security.code_mobile', jsonb_build_object('text', 'Sign-in codes can now come to your mobile.'), '/profile');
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


-- A browser that this person never signed in on before. The first one of all is where they begin, not news.
drop function public.auth_record_sign_in(text, uuid, text, text, text);

CREATE OR REPLACE FUNCTION public.auth_record_sign_in(p_secret text, p_user_id uuid, p_method text, p_ip text, p_user_agent text, p_device text default null, p_device_name text default null)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_hash text := encode(extensions.digest(p_device, 'sha256'), 'hex'); v_any boolean;
begin
  perform private.check_server_secret(p_secret);
  if p_user_id is null or p_method not in ('password', 'code', 'mobile_code') then return; end if;
  if not exists (select 1 from public.users u where u.id = p_user_id) then return; end if;
  if p_method = 'password' then delete from private.no_password_yet where user_id = p_user_id; end if;
  insert into private.sign_ins (user_id, method, ip, user_agent) values (p_user_id, p_method, left(p_ip, 64), left(p_user_agent, 300));
  delete from private.sign_ins s where s.user_id = p_user_id
    and s.id < (select x.id from private.sign_ins x where x.user_id = p_user_id order by x.id desc offset 49 limit 1);
  if v_hash is null or char_length(p_device) < 32 then return; end if;
  v_any := exists (select 1 from private.known_devices where user_id = p_user_id);
  update private.known_devices set last_seen_at = now() where user_id = p_user_id and device_hash = v_hash;
  if found then return; end if;
  insert into private.known_devices (user_id, device_hash) values (p_user_id, v_hash) on conflict do nothing;
  if v_any then
    perform private.notify((select entity_id from public.users where id = p_user_id), array[p_user_id], 'security.new_device',
      jsonb_build_object('text', 'New sign-in from ' || coalesce(nullif(left(btrim(p_device_name), 80), ''), 'a device we do not know') || '.'), '/profile');
  end if;
end;
$function$
;

revoke all on function public.auth_record_sign_in(text, uuid, text, text, text, text, text) from public, authenticated;
grant execute on function public.auth_record_sign_in(text, uuid, text, text, text, text, text) to anon;
