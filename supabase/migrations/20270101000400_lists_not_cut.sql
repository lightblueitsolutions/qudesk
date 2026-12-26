-- D-0328: a list that shows only a part says so. Each search and list below hands out one row more than its page shows, so the page
-- knows that there are others. The order is settled before the list is cut, so the rows left out are the least wanted ones.

CREATE OR REPLACE FUNCTION public.find_visits(p_location_id uuid, p_q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('visits.view'); v_q text := btrim(coalesce(p_q, '')); m text[];
  v_digits text := regexp_replace(coalesce(p_q, ''), '[^0-9]', '', 'g'); v_names boolean;
  v_date date;
begin
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  if char_length(v_q) < 1 then return '[]'::jsonb; end if;
  v_date := private.business_date(p_location_id);
  m := regexp_match(upper(v_q), '^(?:([A-Z])-?)?([0-9]{1,5})$');
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('visit_id', v.id, 'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
      'token_number', v.token_number, 'token_series', v.token_series, 'status', v.status, 'checked_in_at', v.checked_in_at,
      'person_name', case when v_names then pr.name end, 'phone', case when v_names then private.phone_for_viewer(c.phone_e164, p_location_id) end,
      'provider_name', pv.name) x
    from public.visits v
    left join public.persons pr on pr.id = v.person_id left join public.contacts c on c.id = pr.contact_id
    left join public.providers pv on pv.id = v.first_provider_id
    where v.entity_id = v_entity and v.location_id = p_location_id and v.business_date = v_date and v.status = 'open'
      and ((m is not null and v.token_number = m[2]::int and v.token_series = case when m[1] in ('D', 'P') then m[1] else 'main' end)
        or (v_names and (c.phone_e164 = any (private.exact_numbers(p_q))
            or (char_length(v_digits) >= case when private.allowed_at('contacts.phone_full', p_location_id) then 4 else 99 end and c.phone_e164 like '%' || v_digits)
            or (char_length(v_digits) = 4 and right(c.phone_e164, 4) = v_digits)))
        or (v_names and m is null and char_length(v_q) >= 2 and pr.name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'))
    -- The number itself first, then who came last. One more than the page shows, so that it can say there are others.
    order by (m is not null and v.token_number = m[2]::int and v.token_series = case when m[1] in ('D', 'P') then m[1] else 'main' end) desc nulls last, v.checked_in_at desc
    limit 21) y), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.register_search(p_q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('contacts.view'); v_q text := btrim(coalesce(p_q, '')); v_digits text;
  v_exact text[] := private.exact_numbers(p_q); v_full boolean := private.has_permission('contacts.phone_full');
  v_mine uuid[] := private.my_locations_with('register'); v_all boolean := private.has_all_locations() and v_mine @> private.my_location_ids();
begin
  v_digits := regexp_replace(v_q, '[^0-9]', '', 'g');
  return coalesce((
    with here as materialized (
      select p.contact_id from public.persons p where not v_all and p.entity_id = v_entity and p.contact_id is not null and p.id in (
        select b.person_id from public.bookings b where b.entity_id = v_entity and b.location_id = any (v_mine)
        union select v.person_id from public.visits v where v.entity_id = v_entity and v.location_id = any (v_mine)))
    select jsonb_agg(x.row order by x.last_date desc nulls last)
    from (
      select c.id, max(b.business_date) last_date, jsonb_build_object(
        'contact_id', c.id, 'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end,
        'names', (select jsonb_agg(p2.name order by p2.created_at) from public.persons p2 where p2.contact_id = c.id and p2.identity_removed_at is null),
        'household', (select count(*) from public.persons p2 where p2.contact_id = c.id and p2.identity_removed_at is null),
        'bookings', count(b.id) filter (where coalesce(b.outcome, '') not in ('cancelled', 'moved')),
        'last_date', max(b.business_date),
        'last_provider', (select pv.name from public.bookings b2 join public.persons p3 on p3.id = b2.person_id join public.providers pv on pv.id = b2.provider_id
                          where p3.contact_id = c.id and coalesce(b2.outcome, '') not in ('cancelled', 'moved') order by b2.business_date desc limit 1),
        'last_location', (select l.name from public.bookings b2 join public.persons p3 on p3.id = b2.person_id join public.locations l on l.id = b2.location_id
                          where p3.contact_id = c.id and coalesce(b2.outcome, '') not in ('cancelled', 'moved') order by b2.business_date desc limit 1)) as row
      from public.contacts c
      left join public.persons pr on pr.contact_id = c.id and pr.identity_removed_at is null
      left join public.bookings b on b.person_id = pr.id
      where c.entity_id = v_entity and c.identity_removed_at is null
        -- Another branch's visitor is found by the whole number only.
        and (c.phone_e164 = any (v_exact)
          or ((v_all or c.id in (select contact_id from here))
            and (v_q = ''
              or (v_full and char_length(v_digits) >= 4 and c.phone_e164 like '%' || v_digits || '%')
              -- Without the right to the whole number, the four digits already shown are all there is to search by.
              or (char_length(v_digits) = 4 and right(c.phone_e164, 4) = v_digits)
              or exists (select 1 from public.persons p4 where p4.contact_id = c.id and p4.identity_removed_at is null and lower(p4.name) like '%' || lower(v_q) || '%'))))
      group by c.id
      order by max(b.business_date) desc nulls last, c.id
      limit 101) x), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_bookings(p_location_id uuid, p_q text, p_from date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('bookings.view'); v_q text := btrim(coalesce(p_q, '')); v_phone text;
begin
  perform private.require_location(p_location_id);
  if char_length(v_q) < 2 then return '[]'::jsonb; end if;
  v_phone := case when v_q ~ '^\+?[0-9 ]{7,16}$' then '+' || regexp_replace(v_q, '[^0-9]', '', 'g') end;
  return coalesce((
    select jsonb_agg(row order by upper(row ->> 'reference') = upper(v_q) desc, (row ->> 'business_date'), (row ->> 'bracket_start'))
    from (
      select jsonb_build_object('id', b.id, 'reference', b.reference, 'business_date', b.business_date, 'bracket_start', b.bracket_start,
        'provider_name', pv.name, 'person_name', case when private.allowed_at('contacts.view', p_location_id) then pr.name end, 'phone', private.phone_for_viewer(c.phone_e164, p_location_id), 'no_mobile', b.no_mobile,
        'status', b.status, 'outcome', b.outcome, 'shift_id', b.shift_id) as row
      from public.bookings b
      join public.persons pr on pr.id = b.person_id
      left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id
      where b.entity_id = v_entity and b.location_id = p_location_id
        and b.business_date >= coalesce(p_from, private.business_date(p_location_id))
        and (upper(b.reference) = upper(v_q)
             or (v_phone is not null and (c.phone_e164 = v_phone or c.phone_e164 like '%' || right(v_phone, 10)))
             or (private.allowed_at('contacts.view', p_location_id) and lower(pr.name) like '%' || lower(v_q) || '%'))
      order by upper(b.reference) = upper(v_q) desc, b.business_date, b.bracket_start
      limit 51) x), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.offline_review_list(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_any_permission(array['live.view', 'visits.walk_in']);
begin
  perform private.require_location(p_location_id);
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'visit_id', o.visit_id, 'occurred_at', o.occurred_at, 'reasons', o.reasons,
      'token', case when v.token_series = 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
      'provider', (select name from public.providers where id = v.first_provider_id), 'reviewed', o.reviewed_at is not null) order by o.reviewed_at is not null, o.occurred_at desc)
    from (select * from public.offline_replays o where o.location_id = p_location_id and (o.reviewed_at is null or o.created_at > now() - interval '1 day')
      -- What still has to be looked at first.
      order by o.reviewed_at is not null, o.occurred_at desc limit 101) o join public.visits v on v.id = o.visit_id), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_inactive_masters(p_kind text, p_location_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perm text := case p_kind when 'hall' then 'halls.view' when 'counter' then 'counters.view'
    when 'provider' then 'providers.view' when 'tag' then 'tags.view' when 'pipeline' then 'pipelines.view'
    when 'role' then 'roles.view' end;
  v_entity uuid;
begin
  if v_perm is null then perform private.fail('not_found'); end if;
  v_entity := private.require_permission(v_perm);
  if p_kind in ('hall', 'counter', 'pipeline') then
    if p_location_id is null then perform private.fail('not_found'); end if;
    perform private.require_location(p_location_id);
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'inactive_at', r.deleted_at) order by r.deleted_at desc)
    from (
      select id, name, deleted_at from public.halls where p_kind = 'hall' and entity_id = v_entity and location_id = p_location_id and deleted_at is not null
      union all select id, name, deleted_at from public.counters where p_kind = 'counter' and entity_id = v_entity and location_id = p_location_id and deleted_at is not null
      union all select id, name, deleted_at from public.pipelines where p_kind = 'pipeline' and entity_id = v_entity and location_id = p_location_id and deleted_at is not null
      union all select id, name, deleted_at from public.providers where p_kind = 'provider' and entity_id = v_entity and deleted_at is not null and (private.has_all_locations() or id = any (private.branch_providers()))
      union all select id, name, deleted_at from public.tags where p_kind = 'tag' and entity_id = v_entity and deleted_at is not null
      union all select id, name, deleted_at from public.roles where p_kind = 'role' and entity_id = v_entity and deleted_at is not null
      order by deleted_at desc, id limit 201
    ) r), '[]'::jsonb);
end;
$function$;

-- Two lines of one moment keep one order, so that the export neither skips nor repeats one where it reads on.
create or replace function public.ai_activity(p_all boolean default false, p_user uuid default null, p_role uuid default null,
  p_ai_app text default null, p_from timestamptz default null, p_to timestamptz default null, p_kind text default null,
  p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity();
  v_uid uuid := (select auth.uid());
begin
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if p_all and not private.has_permission('ai_assistant.view') then perform private.fail('forbidden', 'ai_assistant.view'); end if;
  return coalesce((select jsonb_agg(x order by x ->> 'at' desc, (x ->> 'id')::bigint desc) from (
    select jsonb_build_object('id', a.id, 'at', a.created_at, 'user_id', a.actor_user_id, 'user_name', a.actor_display_name,
      'role_name', r.name, 'ai_app', a.diff ->> 'ai_app', 'kind', a.action, 'tool', a.diff ->> 'tool',
      'action', a.diff ->> 'action', 'changed', coalesce((a.diff ->> 'changed')::boolean, false),
      'result', coalesce(a.diff ->> 'result', case a.action when 'ai.refused' then 'refused' else 'done' end),
      'reason', a.diff ->> 'reason', 'record_type', a.diff ->> 'record_type', 'record_id', a.diff ->> 'record_id',
      'link', a.diff ->> 'link') x
    from public.audit_logs a
    left join public.users u on u.id = a.actor_user_id
    left join public.roles r on r.id = u.role_id
    where a.entity_id = v_entity and a.action in ('ai.tool_called', 'ai.connected', 'ai.disconnected', 'ai.refused')
      and (case when p_all then (p_user is null or a.actor_user_id = p_user or (a.diff ->> 'user')::text = p_user::text)
                else (a.actor_user_id = v_uid or a.diff ->> 'user' = v_uid::text) end)
      and (p_role is null or u.role_id = p_role)
      and (p_ai_app is null or a.diff ->> 'ai_app' = p_ai_app)
      and (p_from is null or a.created_at >= p_from) and (p_to is null or a.created_at <= p_to)
      and (p_kind is null or (p_kind = 'changed') = coalesce((a.diff ->> 'changed')::boolean, false))
    order by a.created_at desc, a.id desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) t), '[]'::jsonb);
end;
$$;
