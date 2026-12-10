-- Sign in with a mobile number (owner request 2026-12-10; decision-log D-0153).
--
-- The first sign-in field now takes a username, an email or a mobile number. This function
-- turns a mobile number into the username it belongs to, so the existing lookup
-- (private.find_account, auth_login_lookup, auth_otp_request) and its lockout, rate limits
-- and second factor stay exactly as they are. private.find_account is deliberately NOT
-- redefined here.
--
-- Rules:
--   * An exact username or email always wins, so a numeric username keeps working.
--   * A number is cleaned (spaces, dashes, dots, brackets), "00" becomes "+", and a bare
--     10-digit number, "0" + 10 digits or "91" + 10 digits gets India's +91 (the default
--     country, as in the phone fields).
--   * It resolves only when exactly one non-deactivated user has that number. Otherwise the
--     input comes back unchanged and the lookup fails like any unknown identifier, so the
--     answer never tells the browser whether a number is registered.
--   * Server-only: callers must hold the server secret. The result never reaches the browser.

create or replace function public.auth_resolve_identifier(p_secret text, p_identifier text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_in text := btrim(coalesce(p_identifier, ''));
  v_phone text;
  v_username text;
  v_count int;
begin
  perform private.check_server_secret(p_secret);
  if v_in = '' or char_length(v_in) > 254 then return v_in; end if;
  if exists (select 1 from public.users u where lower(u.username) = lower(v_in) or lower(u.email) = lower(v_in))
     or exists (select 1 from public.platform_admins pa where lower(pa.username) = lower(v_in) or lower(pa.email) = lower(v_in)) then
    return v_in;
  end if;
  v_phone := regexp_replace(v_in, '[\s().-]', '', 'g');
  if v_phone !~ '^\+?[0-9]{7,15}$' then return v_in; end if;
  if v_phone like '00%' then v_phone := '+' || substr(v_phone, 3);
  elsif v_phone ~ '^[0-9]{10}$' then v_phone := '+91' || v_phone;
  elsif v_phone ~ '^0[0-9]{10}$' then v_phone := '+91' || substr(v_phone, 2);
  elsif v_phone ~ '^91[0-9]{10}$' then v_phone := '+' || v_phone;
  elsif v_phone !~ '^\+' then return v_in;
  end if;
  select count(*), min(u.username) into v_count, v_username
  from public.users u
  where u.phone = v_phone and u.status <> 'deactivated';
  if v_count = 1 then return v_username; end if;
  return v_in;
end;
$$;

revoke execute on function public.auth_resolve_identifier(text, text) from public;
grant execute on function public.auth_resolve_identifier(text, text) to anon, authenticated;
