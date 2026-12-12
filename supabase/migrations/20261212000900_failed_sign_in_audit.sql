-- LBIT v6.1 §10.1: failed sign-ins go to the audit trail, not only to private.login_attempts.
-- Both outcome functions are copied unchanged from 20261205000600 except one added
-- private.audit line each: a wrong password writes `auth.sign_in_failed` (method password),
-- a wrong code writes it with method code. The actor is "public" (whoever typed it), the
-- resource is the account; no identifier, IP or typed text goes into the diff.
create or replace function public.auth_login_result(p_secret text, p_user_id uuid, p_success boolean, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_fails int; v_entity uuid; v_locked timestamptz;
begin
  perform private.check_server_secret(p_secret);
  if p_user_id is null then return jsonb_build_object('ok', true); end if;
  insert into private.login_attempts (user_id, ip, success) values (p_user_id, left(p_ip, 64), p_success);
  select u.entity_id into v_entity from public.users u where u.id = p_user_id;
  if p_success then
    update public.users set last_sign_in_at = now() where id = p_user_id;
    perform private.audit(v_entity, 'auth.signed_in', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
    return jsonb_build_object('ok', true);
  end if;
  perform private.audit(v_entity, 'auth.sign_in_failed', 'user', p_user_id::text, jsonb_build_object('method', 'password'), null, 'public', null);
  select count(*) into v_fails from private.login_attempts la
    where la.user_id = p_user_id and not la.success and la.created_at > now() - interval '10 minutes'
      and la.created_at > coalesce((select max(s.created_at) from private.login_attempts s
                                    where s.user_id = p_user_id and s.success), '-infinity')
      and la.created_at > coalesce((select l.updated_at from private.account_locks l where l.user_id = p_user_id), '-infinity');
  if v_fails >= 5 then
    v_locked := now() + interval '15 minutes';
    insert into private.account_locks (user_id, locked_until) values (p_user_id, v_locked)
    on conflict (user_id) do update set locked_until = excluded.locked_until, updated_at = now();
    perform private.audit(v_entity, 'auth.locked', 'user', p_user_id::text, jsonb_build_object('failures', v_fails),
      null, 'system', p_user_id);
  end if;
  return jsonb_build_object('ok', true, 'locked_until', v_locked);
end;
$$;

create or replace function public.auth_otp_result(p_secret text, p_user_id uuid, p_success boolean, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint; v_tries int; v_entity uuid;
begin
  perform private.check_server_secret(p_secret);
  select o.id into v_id from private.otp_requests o
    where o.user_id = p_user_id and o.consumed_at is null order by o.created_at desc limit 1 for update;
  if v_id is null then return jsonb_build_object('ok', false); end if;
  select u.entity_id into v_entity from public.users u where u.id = p_user_id;
  if p_success then
    update private.otp_requests set consumed_at = now(), updated_at = now() where id = v_id;
    update public.users set last_sign_in_at = now(), status = case when status = 'invited' then 'active' else status end
      where id = p_user_id;
    perform private.audit(v_entity, 'auth.signed_in_code', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
    return jsonb_build_object('ok', true);
  end if;
  update private.otp_requests set wrong_tries = wrong_tries + 1, updated_at = now(),
    consumed_at = case when wrong_tries + 1 >= 3 then now() end
    where id = v_id returning wrong_tries into v_tries;
  insert into private.login_attempts (user_id, ip, success) values (p_user_id, left(p_ip, 64), false);
  perform private.audit(v_entity, 'auth.sign_in_failed', 'user', p_user_id::text, jsonb_build_object('method', 'code'), null, 'public', null);
  return jsonb_build_object('ok', false, 'tries_left', greatest(0, 3 - v_tries));
end;
$$;
