-- Tag colours are exactly the eight in ux-spec §6.6 (red, amber, blue, green, violet,
-- teal, brown, grey). 0900 had a different list; no tenant has tags yet, so map and swap.

update public.tags set colour = case colour when 'purple' then 'violet' when 'pink' then 'red' else colour end
where colour in ('purple', 'pink');
alter table public.tags drop constraint tags_colour_check;
alter table public.tags add constraint tags_colour_check
  check (colour in ('red', 'amber', 'blue', 'green', 'violet', 'teal', 'brown', 'grey'));

create or replace function private.valid_tag_colour(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$ select p in ('red', 'amber', 'blue', 'green', 'violet', 'teal', 'brown', 'grey') $$;

create or replace function public.save_tag(p_client_event_id uuid, p_tag_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('tags.manage');
  v_prior jsonb;
  v_id uuid := p_tag_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_colour text := coalesce(nullif(p ->> 'colour', ''), 'grey');
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_tag');
  if v_prior is not null then return v_prior; end if;
  if char_length(v_name) not between 1 and 30 then perform private.fail('invalid_name'); end if;
  if not private.valid_tag_colour(v_colour) then perform private.fail('invalid_colour'); end if;
  if exists (select 1 from public.tags where entity_id = v_entity and lower(name) = lower(v_name) and deleted_at is null and id is distinct from v_id) then
    perform private.fail('tag_name_taken');
  end if;
  if v_id is null then
    insert into public.tags (entity_id, name, colour) values (v_entity, v_name, v_colour) returning id into v_id;
  else
    update public.tags set name = v_name, colour = v_colour where id = v_id and entity_id = v_entity and deleted_at is null;
    if not found then perform private.fail('not_found'); end if;
  end if;
  perform private.audit(v_entity, case when p_tag_id is null then 'tags.created' else 'tags.updated' end, 'tag', v_id::text,
    jsonb_build_object('name', v_name, 'colour', v_colour));
  return private.receipt_put(v_entity, p_client_event_id, 'save_tag', jsonb_build_object('id', v_id));
end;
$$;
