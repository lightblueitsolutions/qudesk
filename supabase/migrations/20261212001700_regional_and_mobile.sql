-- v6.1 §3.2 and §5.3 (D-0205).
--
-- 1. "Brand" is never the word for a location (QuDesk has no brand level above locations).
--    Production used Branch and Centre on 2026-12-12, so the check validates at once.
-- 2. A staff mobile number signs in to one account only, product-wide (mobile sign-in finds
--    the account by number, D-0154). Deactivated users do not hold their number. No user on
--    production had a mobile number on 2026-12-12. A clash gives the readable `phone_taken`.

-- ---------------------------------------------------------------- 1. location word
alter table public.entities drop constraint if exists entities_location_word_not_brand;
alter table public.entities add constraint entities_location_word_not_brand
  check (lower(btrim(location_word)) not in ('brand', 'brands') and lower(btrim(location_word_plural)) not in ('brand', 'brands'));

-- ---------------------------------------------------------------- 2. mobile unique product-wide
create unique index if not exists users_phone_uq on public.users (phone) where phone is not null and status <> 'deactivated';

-- Security definer: the check must see every organisation's users, which the caller's RLS hides.
create or replace function private.users_phone_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.phone is not null and new.status <> 'deactivated'
     and (tg_op = 'INSERT' or new.phone is distinct from old.phone or new.status is distinct from old.status)
     and exists (select 1 from public.users u where u.phone = new.phone and u.status <> 'deactivated' and u.id <> new.id) then
    perform private.fail('phone_taken');
  end if;
  return new;
end;
$$;
revoke execute on function private.users_phone_check() from public;
drop trigger if exists users_phone_check on public.users;
create trigger users_phone_check before insert or update of phone, status on public.users
  for each row execute function private.users_phone_check();
