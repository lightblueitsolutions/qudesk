-- Small repairs of milestone 11.

-- A TV notice that cannot be read is always called unreadable: without any TV the database did not look at the number at all.
create or replace function private.message_still_true(o outbox)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case o.kind
    when 'booking_confirmation' then exists (select 1 from public.bookings b where b.id = o.booking_id and b.status = 'booked')
    when 'places_away' then not exists (select 1 from public.queue_entries e where e.id = (o.payload ->> 'queue_entry_id')::uuid and (e.closed_at is not null or e.state not in ('waiting', 'moved_back')))
    when 'ready_for_pickup' then exists (select 1 from public.pipeline_orders p where p.id = o.order_id and p.status = 'open')
    when 'token_issued' then o.visit_id is null or exists (select 1 from public.visits v where v.id = o.visit_id and v.status = 'open')
    when 'tv_offline' then (o.payload ->> 'display_id')::uuid is not null and exists (select 1 from public.displays d where d.id = (o.payload ->> 'display_id')::uuid and d.deleted_at is null
      and coalesce(d.last_heartbeat_at, d.paired_at) < now() - interval '5 minutes')
    -- To the number it was made for, not to one put there since.
    when 'staff_code' then exists (select 1 from public.users u where u.id = o.user_id and u.phone = o.payload ->> 'phone')
    else true end
$function$;
