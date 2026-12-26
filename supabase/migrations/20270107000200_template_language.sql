-- The language a WhatsApp template was approved in (D-0442). Meta keeps "en", "en_US" and "en_GB" apart and
-- refuses a message that asks for the wrong one. It is part of the approval, as the text and the ID are.
alter table public.message_templates
  add column provider_language text check (provider_language ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  add column approved_provider_language text check (approved_provider_language ~ '^[a-z]{2,3}(_[A-Z]{2})?$');

CREATE OR REPLACE FUNCTION private.template_recheck(p_id uuid, p_text text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.message_templates%rowtype;
begin
  select * into r from public.message_templates where id = p_id;
  if not found then return; end if;
  if r.provider_template_id is null and r.approved_provider_template_id is null then
    -- No provider involved: the text is used as saved.
    update public.message_templates set approval_status = 'approved', approved_body = p_text, approved_at = now() where id = p_id;
  elsif p_text is distinct from r.approved_body or r.provider_template_id is distinct from r.approved_provider_template_id
     or r.provider_language is distinct from r.approved_provider_language then
    update public.message_templates set approval_status = 'pending' where id = p_id;
  else
    update public.message_templates set approval_status = 'approved' where id = p_id;
  end if;
end;
$function$
;

drop function public.save_message_template(uuid, uuid, text, text, text, text);
create function public.save_message_template(p_client_event_id uuid, p_location_id uuid, p_kind text, p_language text, p_body text, p_provider_template_id text, p_provider_language text default null)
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
  if p_kind not in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline')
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
revoke all on function public.save_message_template(uuid, uuid, text, text, text, text, text) from public, anon;
grant execute on function public.save_message_template(uuid, uuid, text, text, text, text, text) to authenticated;

CREATE OR REPLACE FUNCTION public.set_message_template_approval(p_client_event_id uuid, p_location_id uuid, p_kind text, p_language text, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('templates.manage'); v_prior jsonb; r public.message_templates%rowtype;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_message_template_approval');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is not null then perform private.require_location(p_location_id); end if;
  if p_status not in ('approved', 'rejected') then perform private.fail('invalid_value'); end if;
  select * into r from public.message_templates
   where entity_id = v_entity and location_id is not distinct from p_location_id and kind = p_kind and language = p_language;
  if not found or r.approval_status <> 'pending' then perform private.fail('template_not_pending'); end if;
  if p_status = 'approved' then
    update public.message_templates
       set approval_status = 'approved', approved_body = private.template_text(v_entity, p_location_id, p_kind, p_language, r.body),
           approved_provider_template_id = r.provider_template_id, approved_provider_language = r.provider_language, approved_at = now(), updated_by = (select auth.uid())
     where id = r.id;
  else
    update public.message_templates set approval_status = 'rejected', updated_by = (select auth.uid()) where id = r.id;
  end if;
  perform private.audit(v_entity, 'templates.' || p_status, 'message_template', r.id::text,
    jsonb_build_object('kind', p_kind, 'language', p_language), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_message_template_approval', jsonb_build_object('id', r.id));
end;
$function$
;

CREATE OR REPLACE FUNCTION private.template_for(p_entity uuid, p_location uuid, p_kind text, p_language text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with rows as (
    select body, provider_template_id, approved_body, approved_provider_template_id, approved_provider_language, (location_id is not null) as at_location
      from public.message_templates
     where entity_id = p_entity and kind = p_kind and language = p_language and (location_id is null or location_id = p_location)
  ), gated as (
    select * from rows where provider_template_id is not null or approved_provider_template_id is not null
     order by at_location desc limit 1
  )
  select case when exists (select 1 from gated)
    then (select jsonb_build_object('body', approved_body, 'provider_template_id', approved_provider_template_id,
      'provider_language', approved_provider_language) from gated)
    else jsonb_build_object(
      'body', coalesce(
        (select body from rows where body is not null order by at_location desc limit 1),
        case when p_language = 'en' and p_kind = 'booking_confirmation'
             then nullif(private.setting_value(p_entity, 'messages.booking_reference_template', p_location) #>> '{}', 'provided')
             when p_language = 'en' and p_kind = 'token_issued'
             then nullif(private.setting_value(p_entity, 'messages.token_template', p_location) #>> '{}', 'provided') end),
      'provider_template_id', null, 'provider_language', null)
  end
$function$
;

