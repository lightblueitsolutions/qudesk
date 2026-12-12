-- v6.1 §11.4 (D-0204): a message text may use only the {{fields}} its message carries.
-- The lists match ALLOWED_FIELDS in lib/messaging/templates.ts (the fields of the provided
-- texts, which are exactly the values put on each outbox row). Checked in the database so a
-- direct call cannot save a text that would go out with a blank where a value was meant.
-- No saved text on production used another field on 2026-12-12.

create or replace function private.template_allowed_fields(p_kind text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'booking_confirmation' then array['reference', 'organisation', 'location', 'date', 'bracket', 'provider']
    when 'token_issued' then array['organisation', 'location', 'token']
    when 'places_away' then array['organisation', 'location', 'token', 'position']
    when 'ready_for_pickup' then array['organisation', 'location', 'token', 'counter']
    when 'link_code' then array['code', 'organisation']
    when 'tv_offline' then array['organisation', 'location', 'display']
    else array[]::text[]
  end;
$$;

create or replace function private.check_template_fields(p_kind text, p_body text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare v_field text;
begin
  if p_body is null then return; end if;
  for v_field in select (regexp_matches(p_body, '\{\{(\w+)\}\}', 'g'))[1] loop
    if not v_field = any (private.template_allowed_fields(p_kind)) then
      perform private.fail('template_unknown_field', v_field);
    end if;
  end loop;
end;
$$;

-- Same as 20261205002000, plus the field check.
create or replace function public.save_message_template(p_client_event_id uuid, p_location_id uuid, p_kind text, p_language text,
  p_body text, p_provider_template_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('templates.manage'); v_prior jsonb; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_message_template');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is not null then perform private.require_location(p_location_id); end if;
  if p_kind not in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline')
     or p_language not in ('en', 'ml') then perform private.fail('invalid_value'); end if;
  if p_body is not null and char_length(btrim(p_body)) not between 1 and 1000 then perform private.fail('invalid_value'); end if;
  perform private.check_template_fields(p_kind, p_body);
  insert into public.message_templates (entity_id, location_id, kind, language, body, provider_template_id, updated_by)
  values (v_entity, p_location_id, p_kind, p_language, nullif(btrim(coalesce(p_body, '')), ''), nullif(btrim(coalesce(p_provider_template_id, '')), ''), (select auth.uid()))
  on conflict (entity_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, language)
  do update set body = excluded.body, provider_template_id = excluded.provider_template_id, updated_by = excluded.updated_by
  returning id into v_id;
  perform private.audit(v_entity, 'templates.saved', 'message_template', v_id::text,
    jsonb_build_object('kind', p_kind, 'language', p_language), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_message_template', jsonb_build_object('id', v_id));
end;
$$;

-- The English booking and token texts are settings (05 #5, #54); check them the same way.
create or replace function private.settings_template_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if jsonb_typeof(new.value) = 'string' and new.value #>> '{}' <> 'provided' then
    perform private.check_template_fields(
      case new.key when 'messages.booking_reference_template' then 'booking_confirmation' else 'token_issued' end,
      new.value #>> '{}');
  end if;
  return new;
end;
$$;

drop trigger if exists settings_template_fields on public.settings;
create trigger settings_template_fields
  before insert or update of value on public.settings
  for each row when (new.key in ('messages.booking_reference_template', 'messages.token_template'))
  execute function private.settings_template_fields();
