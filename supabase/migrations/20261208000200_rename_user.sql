-- Changing a user's username (D-0137). Usernames stay unique across the whole product,
-- users and product admins alike, ignoring case; sign-in finds the account by the new one
-- at once. Same reach as editing the user. Audited with the old and new username.
create or replace function public.rename_user(p_client_event_id uuid, p_user_id uuid, p_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('users.edit');
  v_prior jsonb;
  u public.users;
  v text := lower(btrim(coalesce(p_username, '')));
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'rename_user');
  if v_prior is not null then return v_prior; end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if v !~ '^[a-z0-9_-]{3,30}$' then perform private.fail('invalid_username'); end if;
  if v = lower(u.username) then
    return private.receipt_put(v_entity, p_client_event_id, 'rename_user', jsonb_build_object('ok', true));
  end if;
  if exists (select 1 from public.users where lower(username) = v and id <> p_user_id)
     or exists (select 1 from public.platform_admins where lower(username) = v) then perform private.fail('username_taken'); end if;
  update public.users set username = v where id = p_user_id;
  perform private.audit(v_entity, 'users.renamed', 'user', p_user_id::text,
    jsonb_build_object('before', u.username, 'after', v));
  return private.receipt_put(v_entity, p_client_event_id, 'rename_user', jsonb_build_object('ok', true));
end;
$$;

revoke execute on function public.rename_user(uuid, uuid, text) from public, anon;
grant execute on function public.rename_user(uuid, uuid, text) to authenticated;
