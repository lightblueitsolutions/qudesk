-- D-0290: the User ID. Eight digits for every person, made once by QuDesk, never changed, never given twice.
-- People who are already there get theirs from private.give_user_numbers(), which nothing calls by
-- itself: it changes their rows, so it is started by hand after its own yes. Until then their
-- number is empty and no screen shows one.
create table private.retired_user_numbers (
  user_number text primary key check (user_number ~ '^[1-9][0-9]{7}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.retired_user_numbers enable row level security;
revoke all on private.retired_user_numbers from public, anon, authenticated;
create trigger retired_user_numbers_updated_at before update on private.retired_user_numbers for each row execute function private.set_updated_at();

alter table public.users add column user_number text check (user_number ~ '^[1-9][0-9]{7}$');
create unique index users_user_number_uq on public.users (user_number);
comment on column public.users.user_number is 'The User ID shown to people (v8.1 7.3). Not a sign-in name, no proof of who someone is, never in an address.';

-- The same rule for numbers of any length: the Organisation ID has 10 digits, the User ID 8.
CREATE OR REPLACE FUNCTION private.is_fancy_number(n text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  i int;
  asc_run int := 1;
  desc_run int := 1;
  same_run int := 1;
  max_asc int := 1;
  max_desc int := 1;
  max_same int := 1;
  d int;
  prev int;
begin
  -- repeating blocks up to half the length: 1111111111, 1212121212, 12312312, 12341234
  for period in 1..char_length(n) / 2 loop
    if substr(repeat(substr(n, 1, period), char_length(n)), 1, char_length(n)) = n then
      return true;
    end if;
  end loop;
  prev := substr(n, 1, 1)::int;
  for i in 2..char_length(n) loop
    d := substr(n, i, 1)::int;
    asc_run := case when d = (prev + 1) % 10 then asc_run + 1 else 1 end;
    desc_run := case when d = (prev + 9) % 10 then desc_run + 1 else 1 end;
    same_run := case when d = prev then same_run + 1 else 1 end;
    max_asc := greatest(max_asc, asc_run);
    max_desc := greatest(max_desc, desc_run);
    max_same := greatest(max_same, same_run);
    prev := d;
  end loop;
  -- long counting runs (4+ digits like 3456 or 8765) or 4+ of the same digit in a row
  return max_asc >= 4 or max_desc >= 4 or max_same >= 4;
end;
$function$;

create or replace function private.user_number_taken(p_number text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users where user_number = p_number)
      or exists (select 1 from private.retired_user_numbers where user_number = p_number)
$$;
revoke all on function private.user_number_taken(text) from public, anon, authenticated;

create or replace function private.new_user_number()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v_number text;
begin
  for i in 1..1000 loop
    v_number := (10000000 + private.random_below(90000000))::text;
    if not private.is_fancy_number(v_number) and not private.user_number_taken(v_number) then return v_number; end if;
  end loop;
  perform private.fail('user_number_exhausted');
end;
$$;
revoke all on function private.new_user_number() from public, anon, authenticated;

create or replace function private.user_number_given()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.user_number := private.new_user_number(); -- whatever was typed
  return new;
end;
$$;
revoke all on function private.user_number_given() from public, anon, authenticated;
create trigger user_number_given before insert on public.users for each row execute function private.user_number_given();

create or replace function private.user_number_kept()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- The one exception: a person from before, while private.give_user_numbers() gives them theirs.
  if old.user_number is null and current_setting('qudesk.user_number_for', true) = new.id::text || ':' || new.user_number then return new; end if;
  perform private.fail('user_number_fixed');
end;
$$;
revoke all on function private.user_number_kept() from public, anon, authenticated;
create trigger user_number_kept before update on public.users for each row when (new.user_number is distinct from old.user_number) execute function private.user_number_kept();

create or replace function private.user_number_retired()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.retired_user_numbers (user_number) values (old.user_number) on conflict do nothing;
  return old;
end;
$$;
revoke all on function private.user_number_retired() from public, anon, authenticated;
create trigger user_number_retired after delete on public.users for each row when (old.user_number is not null) execute function private.user_number_retired();

-- Gives everyone without a User ID one, and says how many. Started by hand, once; a second start finds nobody.
create or replace function private.give_user_numbers()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; v_number text; v_ids uuid[] := '{}';
begin
  for r in select id from public.users where user_number is null order by id for update loop
    v_number := private.new_user_number();
    perform set_config('qudesk.user_number_for', r.id::text || ':' || v_number, true);
    update public.users set user_number = v_number where id = r.id;
    v_ids := v_ids || r.id;
  end loop;
  perform set_config('qudesk.user_number_for', '', true);
  -- One line per organisation, counts only.
  for r in select entity_id, count(*)::int n from public.users where id = any (v_ids) group by entity_id loop
    perform private.audit(r.entity_id, 'users.numbers_given', 'entity', r.entity_id::text, jsonb_build_object('count', r.n), null, 'system');
  end loop;
  return cardinality(v_ids);
end;
$$;
revoke all on function private.give_user_numbers() from public, anon, authenticated;
