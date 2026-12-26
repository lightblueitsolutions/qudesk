-- Technical copies do not outlive their use (07 §5, D-0340). The answer of an action is kept so that a repeated press
-- does nothing twice; two days are enough for that. Copies made before this release stay until the owner says yes:
-- then the mark below is moved back, and the next hourly run removes them.
insert into private.app_config (key, value) values ('receipts_kept_from', now()::text) on conflict (key) do nothing;

-- Hourly, as before: the booking page's codes, now with their counters and unsent texts, and the copies of answers.
create or replace function private.job_link_codes_cleanup()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  delete from private.link_codes where created_at < now() - interval '1 day';
  get diagnostics v_n = row_count;
  delete from private.rate_limits where bucket like 'link\_code:%' and window_start < now() - interval '1 day';
  update public.outbox set payload = payload - 'phone' - 'code' where kind = 'link_code' and payload ?| array['phone', 'code'] and created_at < now() - interval '1 day';
  -- In parts, so that a large number of old copies never holds up the rest: what is left goes an hour later.
  delete from private.action_receipts where (entity_id, client_event_id) in (
    select entity_id, client_event_id from private.action_receipts where created_at < now() - interval '48 hours'
      and created_at >= (select value::timestamptz from private.app_config where key = 'receipts_kept_from') order by created_at limit 20000);
  -- Numbers a device kept for a day: it may still send them for 35 days (06 §5).
  delete from public.token_reservations where business_date < current_date - 35
    and created_at >= (select value::timestamptz from private.app_config where key = 'receipts_kept_from');
  return v_n;
end;
$$;
revoke all on function private.job_link_codes_cleanup() from public, anon, authenticated;
