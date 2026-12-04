-- Registry entries whose value lives on a record (halls.seats, counters.call_by,
-- providers.target_minutes, shift caps, display options, ...) are edited on that record's
-- form and saved by its own function. They never get a row in public.settings, so there is
-- exactly one place each value is stored (decision-log D-0027).

alter table public.setting_definitions add column stored_on text;

create or replace function private.settings_not_record_backed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.setting_definitions d where d.key = new.key and d.stored_on is not null) then
    perform private.fail('setting_on_record', new.key);
  end if;
  return new;
end;
$$;

create trigger settings_not_record_backed before insert or update on public.settings
  for each row execute function private.settings_not_record_backed();
