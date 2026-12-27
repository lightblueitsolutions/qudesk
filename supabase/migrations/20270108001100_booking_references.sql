-- A booking reference is never given twice in one year (02 §6.2, D-0478). Without a date in the format the count started again
-- each day, so the first booking of the second day was refused; a changed format could also meet a reference of before.

create or replace function private.next_booking_reference(p_entity uuid, p_date date)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_fmt jsonb := coalesce(private.setting_value(p_entity, 'booking.reference_format'), '{}'::jsonb);
  v_prefix text := upper(coalesce(v_fmt ->> 'prefix', 'BK'));
  v_date text := coalesce(v_fmt ->> 'date', 'MMDD');
  v_digits int := least(greatest(coalesce((v_fmt ->> 'sequenceDigits')::int, 3), 2), 6);
  -- Without a date one count runs through the year; it is kept on the first of January.
  v_count_on date := case when v_date = 'none' then date_trunc('year', p_date)::date else p_date end;
  v_n int;
  v_part text;
  v_ref text;
begin
  v_part := case v_date when 'DDMM' then to_char(p_date, 'DDMM') when 'YYMMDD' then to_char(p_date, 'YYMMDD') when 'none' then null else to_char(p_date, 'MMDD') end;
  loop
    insert into private.booking_ref_counters (entity_id, business_date, last_number) values (p_entity, v_count_on, 1)
    on conflict (entity_id, business_date) do update set last_number = private.booking_ref_counters.last_number + 1
    returning last_number into v_n;
    v_ref := concat_ws('-', nullif(v_prefix, ''), v_part, lpad(v_n::text, greatest(v_digits, length(v_n::text)), '0'));
    exit when not exists (select 1 from public.bookings b where b.entity_id = p_entity and b.reference = v_ref and b.ref_year = extract(year from p_date)::int);
  end loop;
  return v_ref;
end;
$function$;
