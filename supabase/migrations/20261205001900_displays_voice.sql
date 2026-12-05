-- Phase 7: displays and voice (03 §12, 06 §8, ux-spec 10.8 and 10.9).
-- The TV feed, the TV's public "changed" ping, voice calls without replay, tenant voice
-- clips, the screen health read and the offline alert job.

-- ---------------------------------------------------------------- display columns
-- tv_topic: the random name of the TV's public Realtime channel. Messages on it carry only
-- {kind: 'changed'}; the TV then re-reads its feed through the server route. Never sent to
-- a signed-in browser (column grants below leave it out).
alter table public.displays
  add column tv_topic text not null default encode(extensions.gen_random_bytes(16), 'hex'),
  add column offline_alerted_at timestamptz,
  add column test_voice_at timestamptz;
create unique index displays_tv_topic_unique on public.displays (tv_topic);
grant select (test_voice_at) on public.displays to authenticated;

-- ---------------------------------------------------------------- voice clips
-- A tenant's own recording for a clip key ('n/23', 'phrase/token_number', 'letter/d',
-- 'counter/<counter id>') in one visitor language. The audio lives in the public "voice"
-- bucket under the organisation's folder with a random file name.
create table public.voice_clips (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  language text not null check (language in ('en', 'ml')),
  clip_key text not null check (clip_key ~ '^(n/([0-9]|[1-9][0-9]{1,2})|phrase/(token_number|please_go_to|recall|counter)|letter/[a-z]|counter/[0-9a-f-]{36})$'),
  storage_path text not null check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(mp3|ogg|wav|webm|m4a)$'),
  created_by uuid references public.users (id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index voice_clips_live_unique on public.voice_clips (entity_id, language, clip_key) where deleted_at is null;
create index voice_clips_entity_idx on public.voice_clips (entity_id, language) where deleted_at is null;
create trigger voice_clips_updated_at before update on public.voice_clips for each row execute function private.set_updated_at();
alter table public.voice_clips enable row level security;
create policy voice_clips_read on public.voice_clips for select to authenticated
  using (entity_id = (select private.current_entity_id()));
grant select on public.voice_clips to authenticated;

-- Storage: one public bucket. System clips sit under system/<language>/; an organisation
-- may write only under its own id folder, and only with displays.manage. Skipped where
-- Storage is not installed (local tests).
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') and to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('voice', 'voice', true, 1048576, array['audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/mp4'])
    on conflict (id) do nothing;
    execute $p$create policy voice_tenant_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'voice' and (storage.foldername(name))[1] = (select private.current_entity_id())::text
                  and (select private.has_permission('displays.manage')))$p$;
    execute $p$create policy voice_tenant_delete on storage.objects for delete to authenticated
      using (bucket_id = 'voice' and (storage.foldername(name))[1] = (select private.current_entity_id())::text
             and (select private.has_permission('displays.manage')))$p$;
  end if;
end;
$$;

-- Records an uploaded clip (the file is already in the organisation's folder); replaces
-- the live clip for the same key and language.
create or replace function public.save_voice_clip(p_client_event_id uuid, p_language text, p_clip_key text, p_storage_path text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('displays.manage'); v_prior jsonb; v_id uuid; v_old text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_voice_clip');
  if v_prior is not null then return v_prior; end if;
  if p_language not in ('en', 'ml') then perform private.fail('invalid_value'); end if;
  if split_part(coalesce(p_storage_path, ''), '/', 1) <> v_entity::text then perform private.fail('not_found'); end if;
  if p_clip_key like 'counter/%' and not exists (select 1 from public.counters
      where id = substr(p_clip_key, 9)::uuid and entity_id = v_entity and deleted_at is null) then
    perform private.fail('not_found');
  end if;
  update public.voice_clips set deleted_at = now()
  where entity_id = v_entity and language = p_language and clip_key = p_clip_key and deleted_at is null
  returning storage_path into v_old;
  insert into public.voice_clips (entity_id, language, clip_key, storage_path, created_by)
  values (v_entity, p_language, p_clip_key, p_storage_path, (select auth.uid()))
  returning id into v_id;
  perform private.audit(v_entity, 'voice_clips.saved', 'voice_clip', v_id::text, jsonb_build_object('language', p_language, 'clip_key', p_clip_key), null);
  return private.receipt_put(v_entity, p_client_event_id, 'save_voice_clip', jsonb_build_object('id', v_id, 'replaced_path', v_old));
end;
$$;

create or replace function public.delete_voice_clip(p_client_event_id uuid, p_clip_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('displays.manage'); v_prior jsonb; v_path text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_voice_clip');
  if v_prior is not null then return v_prior; end if;
  update public.voice_clips set deleted_at = now() where id = p_clip_id and entity_id = v_entity and deleted_at is null
  returning storage_path into v_path;
  if v_path is null then perform private.fail('not_found'); end if;
  perform private.audit(v_entity, 'voice_clips.deleted', 'voice_clip', p_clip_id::text, '{}', null);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_voice_clip', jsonb_build_object('storage_path', v_path));
end;
$$;

-- ---------------------------------------------------------------- the TV ping
-- Every write that changes what a TV shows already broadcasts on the location's front desk
-- topic (and pipeline topics). Those now also send a bare "changed" ping on the public
-- topic of each TV at the location. Kinds only: no ids, names or tokens.
create or replace function private.tv_ping(p_location uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_topic text;
begin
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is null then return; end if;
  for v_topic in select tv_topic from public.displays where location_id = p_location and deleted_at is null and secret_hash is not null loop
    execute 'select realtime.send($1, $2, $3, false)' using jsonb_build_object('kind', 'changed'), 'changed', 'tv:' || v_topic;
  end loop;
exception when others then
  null; -- a ping never fails the write; the TV re-reads every 5 s anyway
end;
$$;

create or replace function private.broadcast(p_topic text, p_kind text, p_ids jsonb default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_loc uuid;
begin
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is not null then
    execute 'select realtime.send($1, $2, $3, true)' using jsonb_build_object('kind', p_kind) || p_ids, p_kind, p_topic;
  end if;
  if p_topic like 'location:%:frontdesk' then
    perform private.tv_ping(split_part(p_topic, ':', 2)::uuid);
  elsif p_topic like 'pipeline:%' then
    select location_id into v_loc from public.pipelines where id = substr(p_topic, 10)::uuid;
    if v_loc is not null then perform private.tv_ping(v_loc); end if;
  end if;
exception when others then
  null; -- a broadcast never fails the write; screens re-read every 15 s anyway
end;
$$;

-- ---------------------------------------------------------------- the TV feed
-- Token text as the TV shows it, with the masked name only when the display opted in
-- (03 §12: first 3 letters plus an ellipsis). Never a phone, a tag or a full name.
create or replace function private.tv_token(p_visit uuid, p_provider uuid, p_masked boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
    'number', v.token_number,
    'letter', case v.token_series when 'main' then lower(pv.display_prefix) else lower(v.token_series) end,
    'masked', case when p_masked and pr.name is not null then left(btrim(pr.name), 3) || '…' end)
  from public.visits v left join public.providers pv on pv.id = p_provider left join public.persons pr on pr.id = v.person_id
  where v.id = p_visit
$$;

-- What a TV shows and says (ux-spec 10.9), for one display row.
create or replace function private.display_feed_body(d public.displays)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.locations; v_masked boolean; v_langs jsonb; v_counters uuid[]; v_pipes uuid[]; v_date date;
  v_share boolean; v_cursor bigint;
begin
  select * into l from public.locations where id = d.location_id;
  v_date := private.business_date(l.id);
  v_masked := d.privacy = 'masked_names';
  v_langs := coalesce(private.setting_value(d.entity_id, 'languages.visitor'), '["en"]'::jsonb);
  if d.voice_languages is not null and cardinality(d.voice_languages) > 0 then
    v_langs := coalesce((select jsonb_agg(x) from jsonb_array_elements_text(v_langs) x where x = any (d.voice_languages)), '[]'::jsonb);
  end if;
  select array_agg(dc.counter_id) into v_counters from public.display_counters dc
    join public.counters c on c.id = dc.counter_id and c.deleted_at is null where dc.display_id = d.id;
  v_counters := coalesce(v_counters, '{}');
  -- Pipelines on this TV: those worked or entered at a bound counter (#46 decides whether
  -- several pipeline counters share it; when off, only the first by name shows).
  select array_agg(p.id order by p.name) into v_pipes from public.pipelines p
  where p.location_id = d.location_id and p.deleted_at is null and (
    exists (select 1 from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
            where pv.pipeline_id = p.id and pv.version = p.current_version
              and (s.counter_id = any (v_counters)
                   or (s.counter_id is null and exists (select 1 from public.counters c where c.id = any (v_counters) and c.type = 'pipeline'))))
    or exists (select 1 from public.pipeline_entry_counters pe join public.counters c on c.id = pe.counter_id
               where pe.pipeline_id = p.id and pe.counter_id = any (v_counters) and c.type = 'pipeline'));
  v_share := coalesce(private.setting_value(d.entity_id, 'display.pipelines_share_tv', d.location_id, 'display', d.id), 'true'::jsonb) = 'true'::jsonb;
  if not v_share and cardinality(v_pipes) > 1 then v_pipes := v_pipes[1:1]; end if;
  v_pipes := coalesce(v_pipes, '{}');
  select coalesce(max(e.seq), 0) into v_cursor from public.events e
  where e.location_id = d.location_id and e.counter_id = any (v_counters) and e.kind in ('queue.called', 'queue.recalled')
    and e.occurred_at > now() - interval '1 day';

  return jsonb_build_object(
    'paired', true, 'display_id', d.id, 'name', d.name, 'layout', d.layout, 'hide_first_stage', d.hide_first_stage,
    'tv_topic', d.tv_topic, 'now', now(), 'organisation_name', (select name from public.entities where id = d.entity_id),
    'location_name', l.name,
    'time_zone', coalesce(l.time_zone, (select default_time_zone from public.entities where id = d.entity_id)),
    'time_format', coalesce(l.time_format, (select default_time_format from public.entities where id = d.entity_id)),
    'voice', jsonb_build_object('languages', v_langs, 'repeat', d.voice_repeat,
      'clips', coalesce((select jsonb_agg(jsonb_build_object('language', vc.language, 'key', vc.clip_key, 'path', vc.storage_path))
        from public.voice_clips vc where vc.entity_id = d.entity_id and vc.deleted_at is null
          and (vc.clip_key not like 'counter/%' or substr(vc.clip_key, 9)::uuid = any (v_counters))), '[]'::jsonb),
      'test_at', d.test_voice_at),
    -- The organisation's and location's word overrides, so the TV uses the tenant's words.
    'labels', jsonb_build_object(
      'organisation', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                       where lb.entity_id = d.entity_id and lb.location_id is null and lb.language = 'en'),
      'location', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                   where lb.entity_id = d.entity_id and lb.location_id = d.location_id and lb.language = 'en')),
    'counters', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'number', c.number) order by c.number)
      from public.counters c where c.id = any (v_counters)), '[]'::jsonb),
    -- Current calls at the bound counters, newest call first.
    'calling', coalesce((select jsonb_agg(x.j order by x.at desc) from (
        select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
          'recall', q.recall_count, 'returning', q.label = 'returning', 'called_at', q.last_called_at,
          'provider_name', pv.name) j, q.last_called_at at
        from public.counters c join lateral (select * from private.counter_current(c.id)) q on q.id is not null
        left join public.providers pv on pv.id = q.provider_id
        where c.id = any (v_counters)) x), '[]'::jsonb),
    -- Waiting at the bound counters' current shifts, in queue order; the TV shows five.
    'next', coalesce((select jsonb_agg(x.j order by x.k) from (
        select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
          'returning', q.label = 'returning') j, q.sort_key k
        from public.counters c join lateral (select * from private.counter_shift(c.id)) s on s.id is not null
        join public.queue_entries q on q.queue_id = s.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back')
        where c.id = any (v_counters) and c.type = 'service'
        order by q.sort_key limit 40) x), '[]'::jsonb),
    -- One column per bound service counter (layout "one column per provider").
    'columns', coalesce((select jsonb_agg(jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
        'provider_name', (select pv.name from private.counter_shift(c.id) s join public.providers pv on pv.id = s.provider_id where s.id is not null),
        'current', (select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('recall', q.recall_count)
                    from private.counter_current(c.id) q where q.id is not null),
        'next', coalesce((select jsonb_agg(y.j order by y.k) from (
            select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('returning', q.label = 'returning') j, q.sort_key k
            from private.counter_shift(c.id) s join public.queue_entries q on q.queue_id = s.queue_id and q.closed_at is null
              and q.state in ('waiting', 'moved_back')
            where s.id is not null order by q.sort_key limit 5) y), '[]'::jsonb)) order by c.number)
      from public.counters c where c.id = any (v_counters) and c.type = 'service'), '[]'::jsonb),
    -- Pipeline boards: open orders by stage; Ready shows for #47 minutes after ready.
    'pipelines', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'stages', (select jsonb_agg(jsonb_build_object('position', st.position, 'name', st.name, 'is_done', st.is_done,
            'tokens', coalesce((select jsonb_agg(private.tv_token(o.visit_id, null, v_masked) -> 'token' order by o.stage_entered_at)
              from public.pipeline_orders o
              where o.pipeline_id = p.id and o.status = 'open' and o.stage_position = st.position
                and (o.ready_at is null or o.ready_at > now() - make_interval(mins =>
                  coalesce((private.setting_value(d.entity_id, 'pipeline.ready_on_tv_minutes', d.location_id, 'pipeline', p.id) #>> '{}')::int, 3)))),
              '[]'::jsonb)) order by st.position)
          from public.pipeline_stages st join public.pipeline_versions pv on pv.id = st.pipeline_version_id
          where pv.pipeline_id = p.id and pv.version = p.current_version)) order by p.name)
      from public.pipelines p where p.id = any (v_pipes)), '[]'::jsonb),
    -- Voice: calls of the last 20 seconds, with their sequence numbers. The TV plays only
    -- those after its cursor, and resets the cursor without playing after any gap (no replay).
    'cursor', v_cursor,
    'calls', coalesce((select jsonb_agg(x.j order by x.seq) from (
        select e.seq, private.tv_token(e.visit_id, (e.data -> 'after' ->> 'provider_id')::uuid, false) - 'masked'
          || jsonb_build_object('seq', e.seq, 'counter_id', c.id, 'counter_number', c.number, 'counter_name', c.name,
             'recall', coalesce((e.data -> 'after' ->> 'recall_count')::int, 0)) j
        from public.events e join public.counters c on c.id = e.counter_id
        where e.location_id = d.location_id and e.counter_id = any (v_counters) and e.kind in ('queue.called', 'queue.recalled')
          and e.occurred_at > now() - interval '20 seconds'
          and not exists (select 1 from public.events r where r.reverses_event_id = e.id)) x), '[]'::jsonb));
end;
$$;

-- The paired TV's read. Called only through the server route.
create or replace function public.display_feed(p_secret text, p_device_secret text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare d public.displays;
begin
  perform private.check_server_secret(p_secret);
  d := private.display_for_secret(p_device_secret);
  if d.id is null then return jsonb_build_object('paired', false); end if;
  return private.display_feed_body(d);
end;
$$;

-- The display preview in Settings (ux-spec 10.8): the same board, for staff who manage TVs.
-- The TV's channel name stays out.
create or replace function public.display_preview(p_display_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('displays.manage'); d public.displays;
begin
  select * into d from public.displays where id = p_display_id and entity_id = v_entity and deleted_at is null;
  if d.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(d.location_id);
  return private.display_feed_body(d) - 'tv_topic' || jsonb_build_object('tv_topic', '');
end;
$$;

-- The heartbeat also tells the TV whether it is still paired (unpairing blanks it).
create or replace function public.display_heartbeat(p_secret text, p_device_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare d public.displays;
begin
  perform private.check_server_secret(p_secret);
  d := private.display_for_secret(p_device_secret);
  if d.id is null then return jsonb_build_object('paired', false); end if;
  update public.displays set last_heartbeat_at = now() where id = d.id;
  return jsonb_build_object('paired', true);
end;
$$;

-- "Test voice" in the display preview (ux-spec 10.8): the TV plays a sample call at its
-- next read when the request is under a minute old.
create or replace function public.display_test_voice(p_client_event_id uuid, p_display_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('displays.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'display_test_voice');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('displays', p_display_id);
  update public.displays set test_voice_at = now() where id = p_display_id;
  perform private.tv_ping(v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'display_test_voice', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- screen health
-- TVs at a location with their bound counters and last heartbeat (the health chip and the
-- display preview). Signed-in users at the location only.
create or replace function public.display_health(p_location_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity();
begin
  perform private.require_location(p_location_id);
  return jsonb_build_object('now', now(), 'displays', coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', d.name, 'paired', d.secret_hash is not null, 'paired_at', d.paired_at, 'last_heartbeat_at', d.last_heartbeat_at,
      'counter_ids', coalesce((select jsonb_agg(dc.counter_id) from public.display_counters dc where dc.display_id = d.id), '[]'::jsonb)) order by d.name)
    from public.displays d where d.entity_id = v_entity and d.location_id = p_location_id and d.deleted_at is null), '[]'::jsonb));
end;
$$;

-- Every minute: a paired TV with no heartbeat for 5 minutes alerts the people who manage
-- TVs at its location, once per outage (03 §12).
create or replace function private.job_display_health()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare d public.displays; v_n int := 0;
begin
  for d in
    select * from public.displays
    where deleted_at is null and secret_hash is not null
      and coalesce(last_heartbeat_at, paired_at) < now() - interval '5 minutes'
      and (offline_alerted_at is null or offline_alerted_at < coalesce(last_heartbeat_at, paired_at))
    for update skip locked
  loop
    perform private.notify_permission(d.entity_id, 'displays.manage', 'display.offline',
      jsonb_build_object('text', format('%s offline 5 min', d.name)), '/settings/displays', d.location_id);
    update public.displays set offline_alerted_at = now() where id = d.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('qudesk-display-health', '* * * * *', 'select private.job_display_health()');
  end if;
end;
$$;

revoke all on function public.save_voice_clip(uuid, text, text, text), public.delete_voice_clip(uuid, uuid),
  public.display_test_voice(uuid, uuid), public.display_health(uuid), public.display_preview(uuid) from public, anon;
grant execute on function public.save_voice_clip(uuid, text, text, text), public.delete_voice_clip(uuid, uuid),
  public.display_test_voice(uuid, uuid), public.display_health(uuid), public.display_preview(uuid) to authenticated;
revoke all on function private.tv_ping(uuid), private.tv_token(uuid, uuid, boolean), private.job_display_health(),
  private.display_feed_body(public.displays) from public, anon, authenticated;
