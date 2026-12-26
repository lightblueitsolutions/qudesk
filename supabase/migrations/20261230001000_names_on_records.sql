-- D-0292: records keep the names of staff. The limits on who can be seen are for the staff list,
-- search and pickers. A record that points to a person (the sign-in of a provider, the head of a
-- location) names them although the lists no longer do, so that saving the record does not lose them.
create or replace function public.linked_people()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); v_providers boolean := private.has_permission('providers.manage'); v_locations boolean := private.has_permission('locations.manage');
begin
  if not (v_providers or v_locations) then perform private.fail('forbidden'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name) order by u.full_name, u.id)
    from public.users u where u.entity_id = v_entity and (
      (v_providers and exists (select 1 from public.providers pr join public.provider_locations pl on pl.provider_id = pr.id
        where pr.entity_id = v_entity and pr.user_id = u.id and pr.deleted_at is null and pl.location_id = any (private.my_location_ids())))
      or (v_locations and exists (select 1 from public.locations l
        where l.entity_id = v_entity and l.head_user_id = u.id and l.deleted_at is null and l.id = any (private.my_location_ids()))))), '[]'::jsonb);
end;
$$;
revoke all on function public.linked_people() from public, anon;
grant execute on function public.linked_people() to authenticated;

-- The person a provider is already linked to may stay, also after they left; nobody else who left may be chosen.
CREATE OR REPLACE FUNCTION public.save_provider(p_client_event_id uuid, p_provider_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid;
  v_prior jsonb;
  v_id uuid := p_provider_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_target int;
  v_prefix text := nullif(upper(btrim(coalesce(p ->> 'display_prefix', ''))), '');
  v_user uuid := nullif(p ->> 'user_id', '')::uuid;
  v_locs uuid[];
  v_old_locs uuid[];
  v_about text;
begin
  v_entity := private.require_permission('providers.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_provider');
  if v_prior is not null then return v_prior; end if;
  if char_length(v_name) not between 1 and 80 then perform private.fail('invalid_name'); end if;
  begin v_target := coalesce((p ->> 'target_minutes')::int, 10); exception when others then perform private.fail('invalid_target'); end;
  if v_target not between 1 and 240 then perform private.fail('invalid_target'); end if;
  if v_prefix is not null and v_prefix !~ '^[A-Z]$' then perform private.fail('invalid_prefix'); end if;
  if v_prefix in ('D', 'P') then perform private.fail('prefix_reserved'); end if;
  if v_user is not null and not exists (select 1 from public.users where id = v_user and entity_id = v_entity
      and ((status <> 'deactivated' and (private.has_all_locations() or id = any (private.branch_people())))
        or exists (select 1 from public.providers pr where pr.id = v_id and pr.entity_id = v_entity and pr.user_id = v_user))) then
    perform private.fail('invalid_user');
  end if;
  select coalesce(array_agg(x::uuid), '{}') into v_locs from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]')) x;
  if cardinality(v_locs) = 0 then perform private.fail('location_required'); end if;
  perform private.require_locations(v_locs);

  perform private.require_assignable(array(select pr.user_id from public.providers pr where pr.id = v_id and pr.entity_id = v_entity and pr.user_id is not null), array_remove(array[v_user], null));

  if v_id is null then
    insert into public.providers (entity_id, name, target_minutes, display_prefix, user_id)
    values (v_entity, v_name, v_target, v_prefix, v_user) returning id into v_id;
  else
    if not exists (select 1 from public.providers where id = v_id and entity_id = v_entity and deleted_at is null) then perform private.fail('not_found'); end if;
    select coalesce(array_agg(location_id), '{}') into v_old_locs from public.provider_locations where provider_id = v_id;
    -- A branch the caller cannot see stays as it is.
    perform private.require_locations(array(select unnest(v_old_locs) except select unnest(v_locs)));
    update public.providers set name = v_name, target_minutes = v_target, display_prefix = v_prefix, user_id = v_user where id = v_id;
  end if;
  delete from public.provider_locations where provider_id = v_id and not (location_id = any (v_locs));
  insert into public.provider_locations (entity_id, provider_id, location_id) select v_entity, v_id, l from unnest(v_locs) l on conflict do nothing;
  perform private.audit(v_entity, case when p_provider_id is null then 'providers.created' else 'providers.updated' end, 'provider', v_id::text,
    jsonb_build_object('target_minutes', v_target, 'display_prefix', v_prefix, 'user_id', v_user, 'location_ids', to_jsonb(v_locs)));
  return private.receipt_put(v_entity, p_client_event_id, 'save_provider', jsonb_build_object('id', v_id));
exception when unique_violation then
  perform private.fail('provider_user_taken');
  return null;
when sqlstate 'P0001' then
  get stacked diagnostics v_about = pg_exception_detail;
  if private.person_refused(case when sqlerrm = 'QD:person_has_more_rights' then v_about::uuid end, 'save_provider', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$function$;
