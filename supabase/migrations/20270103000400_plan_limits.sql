-- What a plan includes is a real limit (standard §24, D-0372). At the number, the people who can
-- add see a note. A tenth more is allowed for 14 days. After that, new ones are refused. What works
-- is never stopped or changed. Being over again within 30 days goes on with the same 14 days.
-- An organisation without a plan has no limit.

create table private.plan_overruns (
  entity_id uuid not null references public.entities (id),
  kind text not null check (kind in ('users', 'counters', 'displays')),
  over_since timestamptz not null default now(),
  ended_at timestamptz,
  primary key (entity_id, kind)
);
comment on table private.plan_overruns is 'Since when an organisation uses more than its plan includes, and when that ended.';
alter table private.plan_overruns enable row level security;
revoke all on private.plan_overruns from public, anon, authenticated;

-- Used and included, for each kind. The numbers of a plan are for one location; what a closed location still has on record does not count.
create function private.plan_use(p_entity uuid)
returns table (kind text, used int, included int, most int) language sql stable security definer set search_path = '' as $$
  with p as (
    select pl.* from private.current_subscription(p_entity) c join public.plans pl on pl.id = c.plan_id
  ), n as (
    select greatest(count(*), 1)::int as locations from public.locations l where l.entity_id = p_entity and l.deleted_at is null
  ), u as (
    select 'users' as kind, (select count(*) from public.users x where x.entity_id = p_entity and x.status in ('active', 'invited')) as used, (select greatest(p.included_users, 1) from p) as each
    union all select 'counters', (select count(*) from public.counters x join public.locations l on l.id = x.location_id where x.entity_id = p_entity and x.deleted_at is null and l.deleted_at is null), (select p.included_counters from p)
    union all select 'displays', (select count(*) from public.displays x join public.locations l on l.id = x.location_id where x.entity_id = p_entity and x.deleted_at is null and l.deleted_at is null), (select p.included_displays from p)
  )
  select u.kind, u.used::int, u.each * n.locations, u.each * n.locations + ceil(u.each * n.locations * 0.1)::int from u, n
$$;

-- Starts or ends the 14 days, and says whether one more was still allowed.
create function private.plan_note(p_entity uuid, p_kind text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v record; v_since timestamptz;
begin
  -- One at a time, so that two people cannot take the last place together.
  perform pg_advisory_xact_lock(hashtextextended('qd_plan:' || p_kind || ':' || p_entity, 0));
  select * into v from private.plan_use(p_entity) x where x.kind = p_kind;
  if v.included is null or v.used <= v.included then
    update private.plan_overruns set ended_at = now() where entity_id = p_entity and kind = p_kind and ended_at is null;
    return true;
  end if;
  insert into private.plan_overruns as o (entity_id, kind) values (p_entity, p_kind)
  on conflict (entity_id, kind) do update set ended_at = null,
    over_since = case when o.ended_at < now() - interval '30 days' then now() else o.over_since end
  returning over_since into v_since;
  return v.used <= v.most and v_since > now() - interval '14 days';
end;
$$;

create function private.plan_note_all(p_entity uuid)
returns void language sql security definer set search_path = '' as $$
  select private.plan_note(p_entity, k) from unnest(array['counters', 'displays', 'users']) k
$$;

-- For users, counters and displays. TG_ARGV[0] is the kind.
create function private.plan_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_entity uuid; v_new boolean := false; v_ok boolean;
begin
  if tg_op = 'DELETE' then
    v_entity := old.entity_id;
  else
    v_entity := new.entity_id;
    if tg_argv[0] = 'users' then
      v_new := new.status in ('active', 'invited') and (tg_op = 'INSERT' or old.status not in ('active', 'invited'));
    else
      v_new := new.deleted_at is null and (tg_op = 'INSERT' or old.deleted_at is not null);
    end if;
  end if;
  v_ok := private.plan_note(v_entity, tg_argv[0]);
  if v_new and not v_ok and coalesce(current_setting('qd.plan_free', true), '') <> '1' then
    perform private.fail(case tg_argv[0] when 'users' then 'plan_limit_users' when 'counters' then 'plan_limit_counters' else 'plan_limit_displays' end);
  end if;
  return null;
end;
$$;
create trigger users_plan_limit after insert or delete on public.users for each row execute function private.plan_limit('users');
create trigger users_plan_limit_again after update of status on public.users for each row when (old.status is distinct from new.status) execute function private.plan_limit('users');
create trigger counters_plan_limit after insert or delete on public.counters for each row execute function private.plan_limit('counters');
create trigger counters_plan_limit_again after update of deleted_at on public.counters for each row when (old.deleted_at is distinct from new.deleted_at) execute function private.plan_limit('counters');
create trigger displays_plan_limit after insert or delete on public.displays for each row execute function private.plan_limit('displays');
create trigger displays_plan_limit_again after update of deleted_at on public.displays for each row when (old.deleted_at is distinct from new.deleted_at) execute function private.plan_limit('displays');

-- What is included changes with the locations, the term and the plan itself.
create function private.plan_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'plans' then
    perform private.plan_note_all(e.entity_id) from (select distinct s.entity_id from public.subscriptions s where s.plan_id = new.id order by 1) e;
  else
    perform private.plan_note_all(new.entity_id);
  end if;
  return null;
end;
$$;
create trigger locations_plan_room after insert or update of deleted_at on public.locations for each row execute function private.plan_changed();
create trigger subscriptions_plan_room after insert or update of plan_id, status, term_start on public.subscriptions for each row execute function private.plan_changed();
create trigger plans_plan_room after update of included_users, included_counters, included_displays on public.plans for each row execute function private.plan_changed();

-- The one person who must always get in: a rescued Super Admin is not refused by a full plan.
create or replace function private.rescue_super_admin(p_org_number text, p_username text, p_admin uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_entity uuid; u public.users; v_role uuid; v_tier int;
begin
  select id into v_entity from public.entities where org_number::text = p_org_number for update;
  if v_entity is null then perform private.fail('not_found'); end if;
  if exists (select 1 from public.users x join public.roles r on r.id = x.role_id
             where x.entity_id = v_entity and r.tier = 1 and x.status = 'active') then
    perform private.fail('super_admin_exists');
  end if;
  select * into u from public.users where entity_id = v_entity and lower(username) = lower(btrim(p_username)) for update;
  select id into v_role from public.roles where entity_id = v_entity and tier = 1 and deleted_at is null order by created_at limit 1;
  if u.id is null or v_role is null then perform private.fail('not_found'); end if;
  -- They get in with an emailed code only, so the address must be one that can receive it.
  if private.gets_no_mail(u.email) then perform private.fail('no_email'); end if;
  select tier into v_tier from public.roles where id = u.role_id;
  perform set_config('qd.plan_free', '1', true);
  update public.users set role_id = v_role, status = 'active', deactivated_at = null where id = u.id;
  perform set_config('qd.plan_free', '', true);
  perform private.audit(v_entity, 'users.super_admin_rescued', 'user', u.id::text,
    jsonb_build_object('before', jsonb_build_object('status', u.status, 'tier', v_tier), 'after', jsonb_build_object('status', 'active', 'tier', 1)), null,
    case when p_admin is null then 'system' else 'product_admin' end, p_admin);
  -- Old password, two-step app and devices go; the person proves the email address and starts afresh.
  perform private.restart_super_admin(u.id);
  return v_entity;
end;
$$;

-- For the pages where one can be added: only the kinds this person may add, and only at or above the number.
create function private.plan_until(p_entity uuid, p_kind text)
returns date language sql stable security definer set search_path = '' as $$
  select ((o.over_since + interval '14 days') at time zone e.default_time_zone)::date
  from private.plan_overruns o join public.entities e on e.id = o.entity_id
  where o.entity_id = p_entity and o.kind = p_kind and o.ended_at is null
$$;

create function public.my_plan_room()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('kind', x.kind, 'used', x.used, 'included', x.included, 'most', x.most, 'until', private.plan_until(v_entity, x.kind),
      'full', x.used >= x.most or coalesce((select o.over_since < now() - interval '14 days' from private.plan_overruns o where o.entity_id = v_entity and o.kind = x.kind and o.ended_at is null), false)) order by x.kind)
    from private.plan_use(v_entity) x
    where x.used >= x.included
      and private.has_permission(case x.kind when 'users' then 'users.manage' when 'counters' then 'counters.manage' else 'displays.manage' end)), '[]'::jsonb);
end;
$$;

-- The same numbers for the console's page of one organisation.
create function public.console_organisation_use(p_secret text, p_session_hash text, p_org_number text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e public.entities;
begin
  perform private.console_admin(p_secret, p_session_hash);
  select * into e from public.entities where org_number = p_org_number;
  if e.id is null then return null; end if;
  return jsonb_build_object('locations', (select count(*) from public.locations l where l.entity_id = e.id and l.deleted_at is null),
    'use', (select jsonb_agg(jsonb_build_object('kind', x.kind, 'used', x.used, 'included', x.included, 'most', x.most, 'until', private.plan_until(e.id, x.kind)) order by x.kind desc) from private.plan_use(e.id) x));
end;
$$;

revoke all on function private.plan_use(uuid), private.plan_note(uuid, text), private.plan_note_all(uuid), private.plan_limit(), private.plan_changed(), private.plan_until(uuid, text),
  public.my_plan_room(), public.console_organisation_use(text, text, text) from public, anon, authenticated;
grant execute on function public.my_plan_room() to authenticated;
grant execute on function public.console_organisation_use(text, text, text) to anon;

-- The 14 days of whoever is over today start today.
select private.plan_note_all(id) from public.entities;
