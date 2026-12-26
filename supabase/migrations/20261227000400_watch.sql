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

-- One alarm for each change of a row, ever: p_mark tells two changes of the same row apart. Rows
-- cannot be repaired, so it does not close by itself; private.clear_alarm closes it once the
-- change is explained (docs/runbook.md).
create or replace function private.audit_alarm(p_chain text, p_row bigint, p_reason text, p_mark text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_key text := concat_ws(':', p_chain, p_row, p_reason, left(md5(p_mark), 12));
begin
  if exists (select 1 from private.alarms where kind = 'audit_broken' and key = v_key) then return; end if;
  perform private.raise_alarm('audit_broken', v_key, jsonb_build_object('row', p_row, 'reason', p_reason,
    'organisation', (select org_number from public.entities where id::text = p_chain)), interval '100 years');
end;
$$;

create or replace function private.job_audit_check()
returns int language plpgsql security definer set search_path = '' as $$
declare b record; v_found int := 0;
begin
  -- Rows removed from the end: the row where the chain ended last night is gone or different.
  for b in
    select m.chain_key, m.seq, m.hash from private.audit_checkpoints m
    where not exists (select 1 from public.audit_logs a where a.chain_key = m.chain_key and a.seq = m.seq and a.hash = m.hash)
  loop
    perform private.audit_alarm(b.chain_key, b.seq, 'end', b.hash);
    v_found := v_found + 1;
  end loop;
  -- One reading of the whole trail for all chains together; at most 20 rows of one chain are named.
  for b in
    select x.chain_key, x.seq, x.reason from (
      select k.*, row_number() over (partition by k.chain_key order by k.seq) as n from private.audit_chain_breaks() k) x
    where x.n <= 20
  loop
    perform private.audit_alarm(b.chain_key, b.seq, b.reason,
      (select a::text from public.audit_logs a where a.chain_key = b.chain_key and a.seq = b.seq));
    v_found := v_found + 1;
  end loop;
  -- The new marks. A removed end is reported by now, so its mark moves too and the next removal shows.
  delete from private.audit_checkpoints m where not exists (select 1 from public.audit_logs a where a.chain_key = m.chain_key);
  insert into private.audit_checkpoints (chain_key, seq, hash)
  select distinct on (a.chain_key) a.chain_key, a.seq, a.hash from public.audit_logs a order by a.chain_key, a.seq desc
  on conflict (chain_key) do update set seq = excluded.seq, hash = excluded.hash, at = now();
  return v_found;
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
declare j record; h record; d record; v_n int; v_ids bigint[];
begin
  -- Two runs at once would hand out the same alarm twice.
  perform pg_advisory_xact_lock(hashtextextended('qd_job_watch', 0));
  -- Read from outside by the nightly backup job, which fails when this stopped (scripts/backup).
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

  -- Messages: waiting to be sent, or taken by the sender and never finished. After a day the
  -- sender gives a message up, so an older one no longer keeps the alarm open.
  for d in select s.status, (select count(*) from public.outbox o where o.status = s.status
      and o.send_after < now() - interval '10 minutes' and o.send_after > now() - interval '24 hours') as n from (values ('pending'), ('sending')) s (status) loop
    perform private.alarm_while(d.n > 0, 'messages_waiting', d.status, jsonb_build_object('count', d.n));
  end loop;

  -- New staff whose sign-in is not ready: one alarm for each person, by their id.
  for d in select user_id from private.auth_provisioning where done_at is null and created_at < now() - interval '10 minutes' order by created_at limit 200 loop
    perform private.alarm_while(true, 'staff_waiting', d.user_id::text);
  end loop;
  update private.alarms a set cleared_at = now() where a.kind = 'staff_waiting' and a.cleared_at is null
    and not exists (select 1 from private.auth_provisioning p where p.user_id::text = a.key and p.done_at is null);

  for d in select name, due_on, due_on - current_date as days from private.deadlines loop
    perform private.alarm_while(d.days between 8 and 30, 'deadline', d.name || ':30', jsonb_build_object('name', d.name, 'due', d.due_on));
    perform private.alarm_while(d.days <= 7, 'deadline', d.name || ':7', jsonb_build_object('name', d.name, 'due', d.due_on));
  end loop;

  update private.alarms set cleared_at = now() where cleared_at is null and last_at < now() - quiet;

  -- What to email now. When one job skips many records, that is one email: further records of
  -- the same job wait until 6 hours after its last email and then come together.
  select array_agg(a.id) into v_ids from private.alarms a
  where a.cleared_at is null and a.emailed_at is null
    and (a.given_at is null or a.given_at < now() - interval '5 minutes')
    and not (a.kind = 'job_item' and (
      ((a.detail ->> 'wait')::boolean and a.times < 2)
      or exists (select 1 from private.alarms e where e.kind = 'job_item' and e.detail ->> 'job' = a.detail ->> 'job' and e.emailed_at > now() - interval '6 hours')));
  update private.alarms set given_at = now() where id = any (v_ids);

  return coalesce((select jsonb_agg(to_jsonb(g) order by g.id) from (
    select min(x.id) as id, array_agg(x.id order by x.id) as ids, x.kind, x.what as key, count(*)::int as count, min(x.first_at) as first_at,
      (array_agg(x.detail order by x.id))[1] as detail,
      (select jsonb_agg(distinct o) from unnest((array_agg(x.detail -> 'organisation' order by x.id) filter (where x.detail ->> 'organisation' is not null))[1:200]) o) as organisations
    from (select a.*, case a.kind when 'job_item' then a.detail ->> 'job' when 'staff_waiting' then 'all' when 'audit_broken' then split_part(a.key, ':', 1) else a.key end as what
          from private.alarms a where a.id = any (v_ids)) x
    group by x.kind, x.what) g), '[]'::jsonb);
end;
$$;

create or replace function public.job_alarms_emailed(p_ids bigint[])
returns void language sql security definer set search_path = '' as $$
  update private.alarms set emailed_at = now() where id = any (p_ids) and emailed_at is null
$$;

revoke all on function private.audit_alarm(text, bigint, text, text), private.job_audit_check(), private.cron_gap(text) from public, anon, authenticated;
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
