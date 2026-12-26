-- The three numbers of the product never change and are never given twice (D-0360, D-0361;
-- finish plan M7): the Product ID, the Organisation ID and the User ID (the last since M3).
-- Also: each new row of the activity log is sealed with the name, address and browser it shows (D-0362).

-- ---------------------------------------------------------------- mirrored numbers look chosen too
create or replace function private.is_fancy_number(n text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  asc_run int := 1;
  desc_run int := 1;
  same_run int := 1;
  d int;
  prev int;
begin
  -- mirrored: 4711881174
  if n = reverse(n) then return true; end if;
  -- repeating blocks up to half the length: 1111111111, 1212121212, 12312312, 12341234
  for period in 1..char_length(n) / 2 loop
    if substr(repeat(substr(n, 1, period), char_length(n)), 1, char_length(n)) = n then
      return true;
    end if;
  end loop;
  -- counting runs (4+ digits like 3456 or 8765) or 4+ of the same digit in a row
  prev := substr(n, 1, 1)::int;
  for i in 2..char_length(n) loop
    d := substr(n, i, 1)::int;
    asc_run := case when d = (prev + 1) % 10 then asc_run + 1 else 1 end;
    desc_run := case when d = (prev + 9) % 10 then desc_run + 1 else 1 end;
    same_run := case when d = prev then same_run + 1 else 1 end;
    if greatest(asc_run, desc_run, same_run) >= 4 then return true; end if;
    prev := d;
  end loop;
  return false;
end;
$$;

-- ---------------------------------------------------------------- Organisation ID
create table private.retired_org_numbers (
  org_number text primary key check (org_number ~ '^[1-9][0-9]{9}$'),
  created_at timestamptz not null default now()
);
alter table private.retired_org_numbers enable row level security;
comment on table private.retired_org_numbers is 'Organisation IDs of organisations that were removed. Never given again.';

create function private.number_kept()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform private.fail(tg_argv[0]);
  return null;
end;
$$;
create function private.org_number_retired()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.retired_org_numbers (org_number) values (old.org_number) on conflict do nothing;
  return old;
end;
$$;
create function private.org_number_given()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from private.retired_org_numbers r where r.org_number = new.org_number) then
    perform private.fail('org_number_fixed');
  end if;
  return new;
end;
$$;
revoke all on function private.number_kept(), private.org_number_retired(), private.org_number_given() from public, anon, authenticated;

create trigger org_number_given before insert on public.entities
  for each row execute function private.org_number_given();
create trigger org_number_kept before update on public.entities
  for each row when (new.org_number is distinct from old.org_number) execute function private.number_kept('org_number_fixed');
create trigger org_number_retired after delete on public.entities
  for each row execute function private.org_number_retired();

-- A retired number stays retired.
create trigger retired_org_numbers_kept before update or delete on private.retired_org_numbers
  for each row execute function private.forbid_change();
create trigger retired_org_numbers_no_truncate before truncate on private.retired_org_numbers
  for each statement execute function private.forbid_change();
create trigger retired_user_numbers_kept before update or delete on private.retired_user_numbers
  for each row execute function private.forbid_change();
create trigger retired_user_numbers_no_truncate before truncate on private.retired_user_numbers
  for each statement execute function private.forbid_change();

create or replace function private.new_org_number()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare v text;
begin
  for i in 1..1000 loop
    -- 8 random bytes over 9,000,000,000 numbers from 1000000000: the bias is negligible.
    v := (1000000000 + abs(('x' || encode(extensions.gen_random_bytes(8), 'hex'))::bit(64)::bigint % 9000000000))::text;
    if not private.is_fancy_number(v)
      and not exists (select 1 from public.entities e where e.org_number = v)
      and not exists (select 1 from private.retired_org_numbers r where r.org_number = v) then
      return v;
    end if;
  end loop;
  perform private.fail('org_number_exhausted');
end;
$$;

-- ---------------------------------------------------------------- Product ID
-- 15 letters and digits, without look-alikes (0 O o 1 l I). Looks chosen: 3 of the same in a
-- row, 4 in order, or a word a reader would notice.
create function private.is_fancy_product_id(p text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := lower(p);
  c int;
  prev int;
  asc_run int := 1;
  desc_run int := 1;
begin
  if v ~ '(.)\1\1' then return true; end if;
  -- A word of four or more letters holds a vowel, so no run of four letters may hold one.
  if exists (select 1 from regexp_matches(v, '[a-z]{4,}', 'g') m where m[1] ~ '[aeiou]') then return true; end if;
  prev := ascii(substr(v, 1, 1));
  for i in 2..char_length(v) loop
    c := ascii(substr(v, i, 1));
    asc_run := case when c = prev + 1 then asc_run + 1 else 1 end;
    desc_run := case when c = prev - 1 then desc_run + 1 else 1 end;
    if greatest(asc_run, desc_run) >= 4 then return true; end if;
    prev := c;
  end loop;
  return false;
end;
$$;

create function private.new_product_id()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_set constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  v text;
begin
  for i in 1..10000 loop
    select string_agg(substr(v_set, 1 + private.random_below(char_length(v_set)), 1), '') into v from generate_series(1, 15);
    if v ~ '[A-Z]' and v ~ '[a-z]' and v ~ '[0-9]' and not private.is_fancy_product_id(v) then return v; end if;
  end loop;
  raise exception 'no Product ID could be made';
end;
$$;
revoke all on function private.is_fancy_product_id(text), private.new_product_id() from public, anon, authenticated;

create table private.product_identity (
  product_id text primary key
    check (product_id ~ '^[A-Za-z0-9]{15}$' and product_id ~ '[A-Z]' and product_id ~ '[a-z]' and product_id ~ '[0-9]'),
  only_one boolean not null default true unique check (only_one),
  created_at timestamptz not null default now()
);
alter table private.product_identity enable row level security;
comment on table private.product_identity is 'The Product ID: made here once, never changed. Shown only in the Product Admin Console; never in a log, a document or the repository.';
insert into private.product_identity (product_id) values (private.new_product_id());
create trigger product_identity_kept before update or delete on private.product_identity
  for each row execute function private.forbid_change();
create trigger product_identity_no_truncate before truncate on private.product_identity
  for each statement execute function private.forbid_change();

-- ---------------------------------------------------------------- the activity log: what a row shows is sealed with it
-- Rows from here on also carry a second seal over the shown name, the address and the browser. The
-- first seal and the chain stay as they were, so no old row changes.
alter table public.audit_logs add column shown_hash text;
comment on column public.audit_logs.shown_hash is 'Seal over hash, actor_display_name, ip_address and user_agent. Null on rows from before 2027-01-03.';

create function private.audit_shown_hash(p_hash text, p_name text, p_ip text, p_agent text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(jsonb_build_array(p_hash, p_name, p_ip, p_agent)::text, 'sha256'), 'hex')
$$;
revoke all on function private.audit_shown_hash(text, text, text, text) from public, anon, authenticated;

create function private.audit_seal_shown()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.shown_hash := private.audit_shown_hash(new.hash, new.actor_display_name, new.ip_address, new.user_agent);
  return new;
end;
$$;
revoke all on function private.audit_seal_shown() from public, anon, authenticated;
create trigger audit_logs_seal_shown before insert on public.audit_logs
  for each row execute function private.audit_seal_shown();

create or replace function private.audit_chain_breaks(p_chain text default null)
returns table(chain_key text, seq bigint, reason text)
language sql
stable security definer
set search_path = ''
as $$
  with ordered as (
    select a.*, lag(a.hash) over (partition by a.chain_key order by a.seq) as expected_prev,
           lag(a.seq) over (partition by a.chain_key order by a.seq) as prev_seq,
           bool_or(a.shown_hash is not null) over (partition by a.chain_key order by a.seq) as sealed_from_here
    from public.audit_logs a
    where p_chain is null or a.chain_key = p_chain
  )
  select o.chain_key, o.seq, case
      when o.seq <> coalesce(o.prev_seq, 0) + 1 then 'gap'
      when o.prev_hash <> coalesce(o.expected_prev, 'genesis') then 'link'
      else 'hash' end
  from ordered o
  where o.seq <> coalesce(o.prev_seq, 0) + 1
     or o.prev_hash <> coalesce(o.expected_prev, 'genesis')
     or o.hash <> private.audit_row_hash(o.prev_hash, o.chain_key, o.seq, o.entity_id, o.location_id, o.actor_user_id,
          o.actor_kind, o.action, o.resource_type, o.resource_id, o.diff, o.created_at)
     or (o.sealed_from_here and o.shown_hash is distinct from
          private.audit_shown_hash(o.hash, o.actor_display_name, o.ip_address, o.user_agent))
$$;
