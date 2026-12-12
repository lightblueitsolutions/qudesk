-- v6.1 §11.4 (D-0209): a text sent through an SMS (DLT) or WhatsApp provider must be the text
-- the provider approved. Each template row now keeps the last approved text and template ID.
-- Editing the text or the ID of a template that has a provider template ID puts it back to
-- "waiting for approval"; until someone with templates.manage marks the new text approved,
-- automatic messages keep going out with the last approved text and ID. A template with no
-- provider template ID needs no approval (wa.me taps and printing send nothing through a
-- provider). Existing rows count as approved as they stand.

alter table public.message_templates
  add column approval_status text not null default 'approved' check (approval_status in ('pending', 'approved', 'rejected')),
  add column approved_body text check (approved_body is null or char_length(approved_body) <= 1000),
  add column approved_provider_template_id text check (approved_provider_template_id is null or char_length(approved_provider_template_id) <= 120),
  add column approved_at timestamptz;

-- The text a template row stands for now: its own body, or for the English booking and token
-- messages the text kept in settings (05 #5, #54). Null means the provided text.
create or replace function private.template_text(p_entity uuid, p_location uuid, p_kind text, p_language text, p_body text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_body,
    case when p_language = 'en' and p_kind = 'booking_confirmation'
         then nullif(private.setting_value(p_entity, 'messages.booking_reference_template', p_location) #>> '{}', 'provided')
         when p_language = 'en' and p_kind = 'token_issued'
         then nullif(private.setting_value(p_entity, 'messages.token_template', p_location) #>> '{}', 'provided') end)
$$;

update public.message_templates
   set approved_body = private.template_text(entity_id, location_id, kind, language, body),
       approved_provider_template_id = provider_template_id,
       approved_at = updated_at;

-- After a change, decide whether the row still matches what was approved.
create or replace function private.template_recheck(p_id uuid, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare r public.message_templates%rowtype;
begin
  select * into r from public.message_templates where id = p_id;
  if not found then return; end if;
  if r.provider_template_id is null and r.approved_provider_template_id is null then
    -- No provider involved: the text is used as saved.
    update public.message_templates set approval_status = 'approved', approved_body = p_text, approved_at = now() where id = p_id;
  elsif p_text is distinct from r.approved_body or r.provider_template_id is distinct from r.approved_provider_template_id then
    update public.message_templates set approval_status = 'pending' where id = p_id;
  else
    update public.message_templates set approval_status = 'approved' where id = p_id;
  end if;
end;
$$;

-- Same as 20261212001600, plus the approval recheck.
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
  perform private.template_recheck(v_id, private.template_text(v_entity, p_location_id, p_kind, p_language,
    nullif(btrim(coalesce(p_body, '')), '')));
  perform private.audit(v_entity, 'templates.saved', 'message_template', v_id::text,
    jsonb_build_object('kind', p_kind, 'language', p_language), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_message_template', jsonb_build_object('id', v_id));
end;
$$;

-- Records the provider's answer for the text that is waiting. Approved: it becomes the text that
-- is sent. Rejected: the last approved text keeps being sent until a new text is approved.
create or replace function public.set_message_template_approval(p_client_event_id uuid, p_location_id uuid, p_kind text,
  p_language text, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
           approved_provider_template_id = r.provider_template_id, approved_at = now(), updated_by = (select auth.uid())
     where id = r.id;
  else
    update public.message_templates set approval_status = 'rejected', updated_by = (select auth.uid()) where id = r.id;
  end if;
  perform private.audit(v_entity, 'templates.' || p_status, 'message_template', r.id::text,
    jsonb_build_object('kind', p_kind, 'language', p_language), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_message_template_approval', jsonb_build_object('id', r.id));
end;
$$;
revoke all on function public.set_message_template_approval(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.set_message_template_approval(uuid, uuid, text, text, text) to authenticated;

-- Sending: a template under a provider ID sends its last approved text and ID; otherwise as before.
create or replace function private.template_for(p_entity uuid, p_location uuid, p_kind text, p_language text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with rows as (
    select body, provider_template_id, approved_body, approved_provider_template_id, (location_id is not null) as at_location
      from public.message_templates
     where entity_id = p_entity and kind = p_kind and language = p_language and (location_id is null or location_id = p_location)
  ), gated as (
    select * from rows where provider_template_id is not null or approved_provider_template_id is not null
     order by at_location desc limit 1
  )
  select case when exists (select 1 from gated)
    then (select jsonb_build_object('body', approved_body, 'provider_template_id', approved_provider_template_id) from gated)
    else jsonb_build_object(
      'body', coalesce(
        (select body from rows where body is not null order by at_location desc limit 1),
        case when p_language = 'en' and p_kind = 'booking_confirmation'
             then nullif(private.setting_value(p_entity, 'messages.booking_reference_template', p_location) #>> '{}', 'provided')
             when p_language = 'en' and p_kind = 'token_issued'
             then nullif(private.setting_value(p_entity, 'messages.token_template', p_location) #>> '{}', 'provided') end),
      'provider_template_id', null)
  end
$$;

-- The English booking and token texts can also change as settings; recheck their rows then.
create or replace function private.settings_template_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_kind text := case new.key when 'messages.booking_reference_template' then 'booking_confirmation' else 'token_issued' end;
        v_text text := nullif(new.value #>> '{}', 'provided');
        v_id uuid;
begin
  if jsonb_typeof(new.value) = 'string' and v_text is not null then
    perform private.check_template_fields(v_kind, v_text);
  end if;
  if new.level in ('organisation', 'location') then
    select id into v_id from public.message_templates
     where entity_id = new.entity_id and kind = v_kind and language = 'en' and body is null
       and location_id is not distinct from (case when new.level = 'location' then new.scope_id end);
    if v_id is not null then perform private.template_recheck(v_id, v_text); end if;
  end if;
  return new;
end;
$$;
