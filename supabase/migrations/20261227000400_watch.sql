-- The nightly tamper check of the audit trail and the every-minute watch (D-0259).

-- Where each chain ended when it was last found intact. A chain cannot show by itself that its
-- newest rows were removed; this mark can.
create table private.audit_checkpoints (
  chain_key text primary key,
  seq bigint not null,
  hash text not null,
  at timestamptz not null default now()
);
alter table private.audit_checkpoints enable row level security;
revoke all on private.audit_checkpoints from public, anon, authenticated;

create or replace function private.job_audit_check()
returns int language plpgsql security definer set search_path = '' as $$
declare c record; v_row bigint; v_reason text; v_broken int := 0;
begin
  for c in
    select k.chain_key, e.org_number, e.id as entity_id
    from (select distinct chain_key from public.audit_logs union select chain_key from private.audit_checkpoints) k
    left join public.entities e on e.id::text = k.chain_key
  loop
    begin
      v_row := null; v_reason := null;
      select b.seq, b.reason into v_row, v_reason from private.audit_chain_breaks(c.chain_key) b order by b.seq limit 1;
      if v_reason is null then
        select m.seq, 'end' into v_row, v_reason from private.audit_checkpoints m
        where m.chain_key = c.chain_key
          and not exists (select 1 from public.audit_logs a where a.chain_key = m.chain_key and a.seq = m.seq and a.hash = m.hash);
      end if;
      if v_reason is null then
        insert into private.audit_checkpoints (chain_key, seq, hash)
        select a.chain_key, a.seq, a.hash from public.audit_logs a where a.chain_key = c.chain_key order by a.seq desc limit 1
        on conflict (chain_key) do update set seq = excluded.seq, hash = excluded.hash, at = now();
        perform private.clear_alarm('audit_broken', c.chain_key);
      else
        v_broken := v_broken + 1;
        perform private.raise_alarm('audit_broken', c.chain_key,
          jsonb_build_object('organisation', c.org_number, 'row', v_row, 'reason', v_reason), interval '50 hours');
      end if;
      perform private.job_item_done('audit_check', c.chain_key);
    exception when others then
      perform private.job_item_failed('audit_check', c.chain_key, c.entity_id, sqlstate, sqlerrm, interval '50 hours');
    end;
  end loop;
  return v_broken;
end;
$$;

-- How long a job may stay silent, from its schedule.
create or replace function private.cron_gap(p_schedule text)
returns interval language sql immutable set search_path = '' as $$
  select case
    when p_schedule = '* * * * *' then interval '10 minutes'
    when p_schedule ~ '^\*/\d+ \* \* \* \*$' then make_interval(mins => 3 * substring(p_schedule from '^\*/(\d+)')::int)
    when p_schedule ~ '^\d+ \* \* \* \*$' then interval '3 hours'
    when p_schedule ~ '^\d+ \d+ \* \* \*$' then interval '26 hours'
    else interval '8 days' end
$$;

-- Looks at everything that must be happening and returns the alarms not emailed yet.
create or replace function public.job_watch(p_signin_ok boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare j record; h record; d record; v_n int; v_oldest timestamptz;
begin
  perform private.beat('app_watch', interval '10 minutes');
  -- The sign-in page answered just now. Its first look starts the clock.
  if p_signin_ok or not exists (select 1 from private.heartbeats where name = 'sign_in_page') then
    perform private.beat('sign_in_page', interval '5 minutes');
  end if;

  -- The scheduler: each job's latest run, and whether that run failed.
  if to_regclass('cron.job_run_details') is not null then
    for j in execute
      'select c.jobname, c.schedule, r.status, r.start_time from cron.job c
       left join lateral (select x.status, x.start_time from cron.job_run_details x where x.jobid = c.jobid order by x.runid desc limit 1) r on true
       where c.jobname like ''qudesk-%'''
    loop
      insert into private.heartbeats (name, at, max_gap) values ('cron:' || j.jobname, coalesce(j.start_time, now()), private.cron_gap(j.schedule))
      on conflict (name) do update set at = greatest(private.heartbeats.at, coalesce(j.start_time, private.heartbeats.at)), max_gap = excluded.max_gap;
      perform private.alarm_while(j.status = 'failed', 'job', j.jobname, jsonb_build_object('job', j.jobname));
    end loop;
  end if;

  for h in select name, at, at < now() - max_gap as late from private.heartbeats loop
    perform private.alarm_while(h.late, 'late', h.name, jsonb_build_object('last', h.at));
  end loop;

  select count(*), min(send_after) into v_n, v_oldest from public.outbox
  where status in ('pending', 'sending') and send_after < now() - interval '10 minutes';
  perform private.alarm_while(v_n > 0, 'messages_waiting', 'all', jsonb_build_object('count', v_n, 'oldest', v_oldest));

  select count(*) into v_n from private.auth_provisioning where done_at is null and created_at < now() - interval '10 minutes';
  perform private.alarm_while(v_n > 0, 'staff_waiting', 'all', jsonb_build_object('count', v_n));

  for d in select name, due_on, due_on - current_date as days from private.deadlines loop
    perform private.alarm_while(d.days between 8 and 30, 'deadline', d.name || ':30', jsonb_build_object('name', d.name, 'due', d.due_on));
    perform private.alarm_while(d.days <= 7, 'deadline', d.name || ':7', jsonb_build_object('name', d.name, 'due', d.due_on));
  end loop;

  update private.alarms set cleared_at = now() where cleared_at is null and last_at < now() - quiet;

  return coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from (
    select id, kind, key, detail, first_at, times from private.alarms
    where cleared_at is null and emailed_at is null order by id limit 50) x), '[]'::jsonb);
end;
$$;

create or replace function public.job_alarms_emailed(p_ids bigint[])
returns void language sql security definer set search_path = '' as $$
  update private.alarms set emailed_at = now() where id = any (p_ids) and emailed_at is null
$$;

revoke all on function private.job_audit_check(), private.cron_gap(text) from public, anon, authenticated;
revoke execute on function public.job_watch(boolean), public.job_alarms_emailed(bigint[]) from public, anon, authenticated;
grant execute on function public.job_watch(boolean), public.job_alarms_emailed(bigint[]) to service_role;

-- The clock for the nightly backup starts now: its first night has 28 hours to arrive.
select private.beat('backup', interval '28 hours');
insert into private.deadlines (name, due_on) values ('supabase_access_token', date '2027-03-04');

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('qudesk-audit-check', '0 22 * * *', 'select private.job_audit_check()');
  end if;
end;
$$;
