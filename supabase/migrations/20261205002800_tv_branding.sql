-- Owner-requested TV redesign (D-0102, ux-spec 10.9 as changed): a logo per location, an
-- announcement line per display, and who serves at each counter for the side-by-side layout.

-- ---------------------------------------------------------------- location logo
-- The file lives in the public "brand" bucket at <organisation id>/<random id>.<ext>. It is
-- shown to visitors (TV, and later prints and booking-link pages), so it is public by URL;
-- the random name keeps it unguessable from outside the organisation.
alter table public.locations
  add column logo_path text check (logo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$');

-- ---------------------------------------------------------------- announcement line
-- One short line of tenant text along the bottom of the TV. Staff-typed, never visitor data.
alter table public.displays
  add column announcement text check (char_length(announcement) between 1 and 140);
grant select (announcement) on public.displays to authenticated;

-- Storage: one public bucket for logos, PNG, JPEG or WebP up to 512 KB (no SVG: it can carry
-- script). An organisation writes only under its own id folder, and only with locations.manage.
-- Skipped where Storage is not installed (local tests).
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') and to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('brand', 'brand', true, 524288, array['image/png', 'image/jpeg', 'image/webp'])
    on conflict (id) do nothing;
    execute $p$create policy brand_tenant_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'brand' and (storage.foldername(name))[1] = (select private.current_entity_id())::text
                  and (select private.has_permission('locations.manage')))$p$;
    execute $p$create policy brand_tenant_delete on storage.objects for delete to authenticated
      using (bucket_id = 'brand' and (storage.foldername(name))[1] = (select private.current_entity_id())::text
             and (select private.has_permission('locations.manage')))$p$;
  end if;
end;
$$;

-- Records a location's uploaded logo (the file is already in the organisation's folder), or
-- removes it when p_storage_path is null. Returns the replaced file's path so the server
-- action can delete it from Storage.
create or replace function public.save_location_logo(p_client_event_id uuid, p_location_id uuid, p_storage_path text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('locations.manage');
  v_prior jsonb;
  v_old text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_location_logo');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if p_storage_path is not null and (p_storage_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$'
      or split_part(p_storage_path, '/', 1) <> v_entity::text) then
    perform private.fail('invalid_value');
  end if;
  select logo_path into v_old from public.locations where id = p_location_id and entity_id = v_entity and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  update public.locations set logo_path = p_storage_path where id = p_location_id;
  perform private.tv_ping(p_location_id);
  perform private.audit(v_entity, case when p_storage_path is null then 'locations.logo_removed' else 'locations.logo_changed' end,
    'location', p_location_id::text, '{}'::jsonb, p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_location_logo',
    jsonb_build_object('ok', true, 'replaced_path', case when v_old is distinct from p_storage_path then v_old end));
end;
$$;
revoke all on function public.save_location_logo(uuid, uuid, text) from public, anon;
grant execute on function public.save_location_logo(uuid, uuid, text) to authenticated;

-- p: name, layout, privacy, voice_languages, voice_repeat, hide_first_stage, counter_ids, announcement.
create or replace function public.save_display(p_client_event_id uuid, p_location_id uuid, p_display_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('displays.manage');
  v_prior jsonb;
  v_id uuid := p_display_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_layout text := coalesce(nullif(p ->> 'layout', ''), 'calls_next_five');
  v_privacy text := coalesce(nullif(p ->> 'privacy', ''), 'tokens_only');
  v_langs text[] := case when jsonb_typeof(p -> 'voice_languages') = 'array' then array(select jsonb_array_elements_text(p -> 'voice_languages')) end;
  v_repeat int := coalesce(nullif(p ->> 'voice_repeat', '')::int, 1);
  v_hide boolean := coalesce((p ->> 'hide_first_stage')::boolean, false);
  v_note text := nullif(btrim(regexp_replace(coalesce(p ->> 'announcement', ''), '\s+', ' ', 'g')), '');
  v_counters uuid[];
  v_old_privacy text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_display');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if char_length(v_name) not between 1 and 60 then perform private.fail('invalid_name'); end if;
  if v_layout not in ('calls_next_five', 'columns_per_counter', 'calls_only', 'pipeline_board') then perform private.fail('invalid_layout'); end if;
  if v_privacy not in ('tokens_only', 'masked_names') then perform private.fail('invalid_privacy'); end if;
  if v_repeat not between 1 and 3 then perform private.fail('invalid_voice_repeat'); end if;
  if char_length(v_note) > 140 then perform private.fail('invalid_announcement'); end if;
  if v_langs is not null and exists (select 1 from unnest(v_langs) l where l !~ '^[a-z]{2}$') then perform private.fail('invalid_language'); end if;
  select coalesce(array_agg(x::uuid), '{}') into v_counters from jsonb_array_elements_text(coalesce(p -> 'counter_ids', '[]')) x;
  perform private.require_counters_at(p_location_id, v_counters);
  if v_id is null then
    insert into public.displays (entity_id, location_id, name, layout, privacy, voice_languages, voice_repeat, hide_first_stage, announcement)
    values (v_entity, p_location_id, v_name, v_layout, v_privacy, v_langs, v_repeat, v_hide, v_note) returning id into v_id;
  else
    if private.record_location('displays', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    select privacy into v_old_privacy from public.displays where id = v_id;
    update public.displays set name = v_name, layout = v_layout, privacy = v_privacy, voice_languages = v_langs,
      voice_repeat = v_repeat, hide_first_stage = v_hide, announcement = v_note where id = v_id;
  end if;
  delete from public.display_counters where display_id = v_id and not (counter_id = any (v_counters));
  insert into public.display_counters (entity_id, display_id, counter_id) select v_entity, v_id, c from unnest(v_counters) c on conflict do nothing;
  perform private.audit(v_entity, case when p_display_id is null then 'displays.created' else 'displays.updated' end, 'display', v_id::text,
    jsonb_build_object('name', v_name, 'layout', v_layout, 'privacy', v_privacy, 'privacy_before', v_old_privacy, 'voice_languages', to_jsonb(v_langs),
      'voice_repeat', v_repeat, 'hide_first_stage', v_hide, 'announcement', v_note, 'counter_ids', to_jsonb(v_counters)), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_display', jsonb_build_object('id', v_id));
end;
$$;


-- What a TV shows and says (ux-spec 10.9), for one display row: adds the logo, the
-- announcement line and the serving staff member's name for each counter column.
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
    -- The location's logo (path in the public "brand" bucket) and the display's announcement line (D-0102).
    'logo_path', l.logo_path, 'announcement', d.announcement,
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
    -- One column per bound service counter, by counter number (layout "side by side": the TV shows two at a time).
    'columns', coalesce((select jsonb_agg(jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
        'counter_number', c.number,
        -- Who serves here now: the provider of the counter's current shift; with none, the
        -- staff member who made this counter's latest call in the last 12 hours (D-0102).
        'provider_name', coalesce(
          (select pv.name from private.counter_shift(c.id) s join public.providers pv on pv.id = s.provider_id where s.id is not null),
          (select u.full_name from public.events e join public.users u on u.id = e.actor_user_id
           where e.counter_id = c.id and e.kind in ('queue.called', 'queue.recalled') and e.occurred_at > now() - interval '12 hours'
           order by e.occurred_at desc limit 1)),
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

