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
declare b record; v_found int := 0;
begin
  for b in
    with found as (
      -- Rows removed from the end: the row where the chain ended last night is gone or different.
      select m.chain_key, m.seq, 'end' as reason, m.hash as mark from private.audit_checkpoints m
      where not exists (select 1 from public.audit_logs a where a.chain_key = m.chain_key and a.seq = m.seq and a.hash = m.hash)
      union all
      -- One reading of the whole trail for all chains together. The mark tells two changes at the
      -- same row apart: what the row says now, and the row that stands before it.
      select k.chain_key, k.seq, k.reason, concat_ws(':', a.hash, a.prev_hash,
          private.audit_row_hash(a.prev_hash, a.chain_key, a.seq, a.entity_id, a.location_id, a.actor_user_id,
            a.actor_kind, a.action, a.resource_type, a.resource_id, a.diff, a.created_at),
          (select max(p.seq) from public.audit_logs p where p.chain_key = k.chain_key and p.seq < k.seq))
      from private.audit_chain_breaks() k join public.audit_logs a on a.chain_key = k.chain_key and a.seq = k.seq),
    keyed as (select f.*, concat_ws(':', f.chain_key, f.seq, f.reason, left(md5(f.mark), 12)) as key from found f),
    -- One alarm for each change, ever. At most 20 new ones of one chain are named in one night.
    fresh as (
      select k.*, row_number() over (partition by k.chain_key order by k.seq) as n from keyed k
      where not exists (select 1 from private.alarms x where x.kind = 'audit_broken' and x.key = k.key))
    select f.*, (select e.org_number from public.entities e where e.id::text = f.chain_key) as organisation from fresh f where f.n <= 20
  loop
    -- Rows cannot be repaired, so this alarm does not close by itself: private.clear_alarm
    -- closes it once the change is explained (docs/runbook.md).
    perform private.raise_alarm('audit_broken', b.key,
      jsonb_build_object('row', b.seq, 'reason', b.reason, 'organisation', b.organisation), interval '100 years');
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

create index outbox_sending_idx on public.outbox (updated_at) where status = 'sending';

-- Looks at everything that must be happening and returns the alarms not emailed yet.
create or replace function public.job_watch(p_signin_ok boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare j record; h record; d record; v_stopped boolean; v_ids bigint[];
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

  -- When the scheduler itself stopped, its every-minute job is late first, and that one alarm speaks for all.
  v_stopped := exists (select 1 from private.heartbeats where name = 'cron:qudesk-minute' and at < now() - max_gap);
  for h in select name, at, at < now() - max_gap as late from private.heartbeats loop
    continue when v_stopped and h.name like 'cron:%' and h.name <> 'cron:qudesk-minute';
    perform private.alarm_while(h.late, 'late', h.name, jsonb_build_object('last', h.at));
  end loop;

  -- Messages: waiting to be sent, or taken by the sender and never finished. The alarm ends after
  -- a day in any case, so that an old message does not keep the next fault silent.
  perform private.alarm_while(m.waiting > 0, 'messages_waiting', 'pending', jsonb_build_object('count', m.waiting)),
          private.alarm_while(m.stuck > 0, 'messages_waiting', 'sending', jsonb_build_object('count', m.stuck))
  from (select (select count(*) from public.outbox o where o.status = 'pending' and o.send_after between now() - interval '24 hours' and now() - interval '10 minutes') as waiting,
               (select count(*) from public.outbox o where o.status = 'sending' and o.updated_at between now() - interval '24 hours' and now() - interval '10 minutes') as stuck) m;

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
  -- the same job wait until 6 hours after its last email and then come together. New staff who
  -- wait for their sign-in: the same, with 1 hour.
  select array_agg(a.id) into v_ids from private.alarms a
  where a.cleared_at is null and a.emailed_at is null
    and (a.given_at is null or a.given_at < now() - interval '5 minutes')
    and not (a.kind = 'job_item' and (
      ((a.detail ->> 'wait')::boolean and a.times < 2)
      or exists (select 1 from private.alarms e where e.kind = 'job_item' and e.detail ->> 'job' = a.detail ->> 'job' and e.emailed_at > now() - interval '6 hours')))
    and not (a.kind = 'staff_waiting' and exists (select 1 from private.alarms e where e.kind = 'staff_waiting' and e.emailed_at > now() - interval '1 hour'));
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

revoke all on function private.job_audit_check(), private.cron_gap(text) from public, anon, authenticated;
revoke execute on function public.job_watch(boolean), public.job_alarms_emailed(bigint[]) from public, anon, authenticated;
grant execute on function public.job_watch(boolean), public.job_alarms_emailed(bigint[]) to service_role;

-- The clock for the nightly backup starts now: the first one has 36 hours to arrive.
-- GitHub starts scheduled work hours late on some days, so a shorter limit would raise false alarms.
select private.beat('backup', interval '36 hours');
insert into private.deadlines (name, due_on) values ('supabase_access_token', date '2027-03-04');

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('qudesk-audit-check', '0 22 * * *', 'select private.job_audit_check()');
  end if;
end;
$$;
