-- Audit log (07 §3.8): append-only, one hash chain per organisation (platform rows form
-- their own chain), inserts serialised per chain, verified nightly.

create table public.audit_logs (
  id bigint generated always as identity primary key,
  entity_id uuid references public.entities (id), -- null = platform action
  chain_key text not null,                         -- entity id, or 'platform'
  seq bigint not null,
  location_id uuid,
  actor_user_id uuid,
  actor_kind text not null check (actor_kind in ('user', 'product_admin', 'system', 'device', 'public')),
  actor_display_name text, -- staff only (07 §3.8); never a visitor's name
  action text not null check (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  resource_type text not null,
  resource_id text,
  diff jsonb not null default '{}'::jsonb,
  ip_address text,
  user_agent text,
  prev_hash text not null,
  hash text not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create unique index audit_logs_chain_uq on public.audit_logs (chain_key, seq);
create index audit_logs_entity_idx on public.audit_logs (entity_id, created_at desc);
create index audit_logs_resource_idx on public.audit_logs (entity_id, resource_type, resource_id, created_at desc);
create index audit_logs_actor_idx on public.audit_logs (entity_id, actor_user_id, created_at desc);
alter table public.audit_logs enable row level security;

create trigger audit_logs_append_only before update or delete on public.audit_logs
  for each row execute function private.forbid_change();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function private.forbid_change();
revoke update, delete, truncate on public.audit_logs from public, anon, authenticated, service_role;

create policy audit_logs_read on public.audit_logs
  for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and (select private.has_permission('audit.view'))
         and (location_id is null or (select private.is_super_admin())
              or location_id = any ((select private.my_location_ids())::uuid[])));
-- Product admins read only the platform chain; tenant data is reached through the audited
-- support function (07 §3.3).
create policy audit_logs_product_admin_read on public.audit_logs
  for select to authenticated using (entity_id is null and (select private.is_product_admin()));
grant select on public.audit_logs to authenticated;

-- Removes anything that looks like personal data before a diff is stored. Functions must
-- not pass visitor names or phones in the first place; this is the safety net.
create or replace function private.audit_scrub(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case jsonb_typeof(p)
    when 'object' then coalesce((
      select jsonb_object_agg(k, case
          when k in ('full_name', 'person_name', 'contact_name', 'phone', 'mobile', 'email', 'password', 'secret', 'token_hash')
            then to_jsonb('[removed]'::text)
          else private.audit_scrub(v) end)
      from jsonb_each(p) as e(k, v)), '{}'::jsonb)
    when 'array' then coalesce((select jsonb_agg(private.audit_scrub(v)) from jsonb_array_elements(p) as a(v)), '[]'::jsonb)
    when 'string' then case when p #>> '{}' ~ '^\+?[0-9][0-9 -]{7,16}$' then to_jsonb('[removed]'::text) else p end
    else p end
$$;

create or replace function private.audit_row_hash(
  p_prev text, p_chain text, p_seq bigint, p_entity uuid, p_location uuid, p_actor uuid, p_kind text,
  p_action text, p_rtype text, p_rid text, p_diff jsonb, p_at timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(p_prev || '|' || jsonb_build_array(
      p_chain, p_seq, p_entity, p_location, p_actor, p_kind, p_action, p_rtype, p_rid, p_diff,
      to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'))::text, 'sha256'), 'hex')
$$;

-- The single way to write an audit row. Called by every write function.
create or replace function private.audit(
  p_entity uuid, p_action text, p_resource_type text, p_resource_id text,
  p_diff jsonb default '{}'::jsonb, p_location uuid default null, p_actor_kind text default null,
  p_actor uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chain text := coalesce(p_entity::text, 'platform');
  v_prev text;
  v_seq bigint;
  v_actor uuid := coalesce(p_actor, (select auth.uid()));
  v_kind text;
  v_name text;
  v_at timestamptz := clock_timestamp();
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  v_diff jsonb := private.audit_scrub(coalesce(p_diff, '{}'::jsonb));
begin
  perform pg_advisory_xact_lock(hashtextextended('qd_audit:' || v_chain, 0));
  select a.hash, a.seq into v_prev, v_seq from public.audit_logs a
    where a.chain_key = v_chain order by a.seq desc limit 1;
  v_prev := coalesce(v_prev, 'genesis');
  v_seq := coalesce(v_seq, 0) + 1;

  v_kind := coalesce(p_actor_kind, case
    when v_actor is null then 'system'
    when exists (select 1 from public.platform_admins pa where pa.user_id = v_actor and pa.active) then 'product_admin'
    else 'user' end);
  if v_actor is not null then
    select u.full_name into v_name from public.users u where u.id = v_actor;
    if v_name is null then
      select pa.full_name into v_name from public.platform_admins pa where pa.user_id = v_actor;
    end if;
  end if;

  insert into public.audit_logs (entity_id, chain_key, seq, location_id, actor_user_id, actor_kind, actor_display_name,
    action, resource_type, resource_id, diff, ip_address, user_agent, prev_hash, hash, created_at, updated_at)
  values (p_entity, v_chain, v_seq, p_location, v_actor, v_kind, v_name, p_action, p_resource_type, p_resource_id, v_diff,
    left(split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip', ''), ',', 1), 64),
    left(v_headers ->> 'user-agent', 300), v_prev,
    private.audit_row_hash(v_prev, v_chain, v_seq, p_entity, p_location, v_actor, v_kind, p_action, p_resource_type,
      p_resource_id, v_diff, v_at),
    v_at, v_at);
end;
$$;

-- Returns every row whose stored hash or link does not match. Empty = chain intact.
create or replace function private.audit_chain_breaks(p_chain text default null)
returns table (chain_key text, seq bigint, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  with ordered as (
    select a.*, lag(a.hash) over (partition by a.chain_key order by a.seq) as expected_prev,
           lag(a.seq) over (partition by a.chain_key order by a.seq) as prev_seq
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
$$;
