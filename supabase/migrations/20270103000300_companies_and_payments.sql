-- What the Product Admin Console does for an organisation (standard §24.6, §24.7; D-0368 to D-0371):
-- terms, payments, plans, adding, suspending, rescuing a Super Admin and the support view. Each
-- change asks for a second step from the last 5 minutes, happens once for one press, and is
-- written in the console's log; what the organisation may know is in its own audit trail too.

-- ---------------------------------------------------------------- terms and payments
-- One row for each term. The three new columns are empty on rows from before: nothing is rewritten.
alter table public.subscriptions add column plan_name text check (char_length(plan_name) between 1 and 60),
  add column term_start date, add column term_end date,
  add column ended_by uuid references public.subscriptions (id),
  add constraint subscriptions_term_check check (term_end >= term_start);
alter table public.subscriptions drop constraint subscriptions_status_check;
alter table public.subscriptions add constraint subscriptions_status_check check (status in ('active', 'suspended', 'cancelled', 'ended'));
comment on column public.subscriptions.ended_by is 'A term without an end got one when this next term was added. Taking the next term back opens it again.';
comment on column public.subscriptions.status is 'active or suspended: counts. ended: stopped early by another plan. cancelled: never took effect.';

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  subscription_id uuid not null references public.subscriptions (id),
  plan_name text not null,
  paid_on date not null,
  amount numeric(12, 2) not null check (amount > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  reference text not null check (char_length(btrim(reference)) between 3 and 80),
  status text not null default 'received' check (status in ('received', 'reversed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.payments is 'Payments received for QuDesk, by payment reference only: never a card or bank account number.';
create index subscriptions_ended_by_idx on public.subscriptions (ended_by) where ended_by is not null;
create index payments_entity_idx on public.payments (entity_id, paid_on desc);
create index payments_subscription_idx on public.payments (subscription_id);
create unique index payments_reference_key on public.payments (entity_id, lower(btrim(reference))) where status = 'received';
alter table public.payments enable row level security;
create policy payments_no_direct_read on public.payments for select to authenticated using (false);
revoke all on public.payments from anon, authenticated;
grant select on public.payments to authenticated;
create trigger payments_updated_at before update on public.payments for each row execute function private.set_updated_at();

create function private.today_of(p_entity uuid)
returns date
language sql
stable security definer
set search_path = ''
as $$
  select (now() at time zone e.default_time_zone)::date from public.entities e where e.id = p_entity
$$;

-- The term that covers today, else the last one that did, else the first one to come.
create function private.current_subscription(p_entity uuid)
returns setof public.subscriptions
language sql
stable security definer
set search_path = ''
rows 1
as $$
  select s.* from public.subscriptions s, lateral (select coalesce(s.term_start, s.started_at::date) as d, private.today_of(p_entity) as today) x
  where s.entity_id = p_entity and s.status in ('active', 'suspended')
  order by (x.d <= x.today) desc, case when x.d <= x.today then x.d end desc, x.d, s.created_at desc
  limit 1
$$;

create function private.check_term(p_start date, p_end date)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_end < p_start then perform private.fail('term_order'); end if;
  if p_end > p_start + 366 * 5 then perform private.fail('term_too_long'); end if;
end;
$$;

-- Anywhere in the text: digits, whatever stands between them, that begin like a card, are as long as one and pass the
-- check every card number passes. A bank's transfer reference (17 digits after its letters) is none.
create function private.looks_like_card(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_or((
    select sum(case when i % 2 = 1 then v when v * 2 > 9 then v * 2 - 9 else v * 2 end) % 10 = 0
    from (select i, substr(reverse(d), i, 1)::int v from generate_series(1, char_length(d)) i) x)), false)
  from (
    select regexp_replace(m[1], '[^0-9]', '', 'g') d from regexp_matches(p, '([0-9](?:[^0-9A-Za-z]*[0-9])*)', 'g') m
    union select m[1] from regexp_matches(p, '([0-9]+)', 'g') m) y
  where char_length(d) in (13, 14, 15, 16, 19) and d ~ '^[2-6]'
$$;
-- Why something was done: at least 5 characters, and no card number (§24.6).
create function private.reason_of(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare v text := btrim(coalesce(p_reason, ''));
begin
  if char_length(v) not between 5 and 300 then perform private.fail('reason_required'); end if;
  if private.looks_like_card(v) then perform private.fail('payment_card'); end if;
  return v;
end;
$$;

create or replace function private.plan_allows_ai(p_entity uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
  select coalesce((
    select p.ai_assistant from private.current_subscription(p_entity) s join public.plans p on p.id = s.plan_id where s.status = 'active'), true)
$$;

create or replace function public.my_subscription()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('subscription.view');
  s record;
begin
  select c.status, coalesce(c.term_start, c.started_at::date) as term_start, coalesce(c.term_end, c.ends_at::date) as term_end,
         coalesce(c.plan_name, p.name) as plan, p.price_per_location_month as price, p.currency,
         p.included_users, p.included_counters, p.included_displays
  into s
  from private.current_subscription(v_entity) c join public.plans p on p.id = c.plan_id;
  return jsonb_build_object(
    'organisation_status', (select e.status from public.entities e where e.id = v_entity),
    'plan', case when s.plan is null then null else jsonb_build_object(
      'name', s.plan, 'status', s.status,
      -- The website from before reads these two; they go in a later release.
      'started_at', s.term_start, 'ends_at', s.term_end,
      'term_start', s.term_start, 'term_end', s.term_end,
      'renewed_to', (select max(x.term_end) from public.subscriptions x where x.entity_id = v_entity and x.status in ('active', 'suspended') and x.term_start > s.term_end),
      'price_per_location_month', s.price, 'currency', s.currency,
      'included_users', s.included_users, 'included_counters', s.included_counters, 'included_displays', s.included_displays) end,
    'since', (select min(coalesce(x.term_start, x.started_at::date)) from public.subscriptions x where x.entity_id = v_entity),
    -- Only the organisation's own payments, and nothing about how one was typed wrongly.
    'payments', coalesce((select jsonb_agg(jsonb_build_object('paid_on', y.paid_on, 'amount', y.amount, 'currency', y.currency, 'plan', y.plan_name, 'reference', y.reference) order by y.paid_on desc, y.created_at desc)
      from public.payments y where y.entity_id = v_entity and y.status = 'received'), '[]'::jsonb),
    'usage', jsonb_build_object(
      'locations', (select count(*) from public.locations l where l.entity_id = v_entity and l.deleted_at is null),
      'users', (select count(*) from public.users u where u.entity_id = v_entity and u.status in ('active', 'invited')),
      'counters', (select count(*) from public.counters c join public.locations l on l.id = c.location_id where c.entity_id = v_entity and c.deleted_at is null and l.deleted_at is null),
      'displays', (select count(*) from public.displays d join public.locations l on l.id = d.location_id where d.entity_id = v_entity and d.deleted_at is null and l.deleted_at is null)));
end;
$$;

-- ---------------------------------------------------------------- the sign-in of organisations knows no Product Admin
create or replace function private.find_account(p_identifier text)
 RETURNS TABLE(user_id uuid, email text, kind text, status text, mfa_required boolean, force_password_reset boolean, entity_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
  select u.id, u.email, 'user', u.status, false, u.force_password_reset, e.status
  from public.users u
  join public.entities e on e.id = u.entity_id
  where lower(u.username) = lower(btrim(p_identifier)) or lower(u.email) = lower(btrim(p_identifier))
  limit 1
$$;
create or replace function private.is_product_admin()
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$ begin return false; end; $$;
comment on function private.is_product_admin() is 'Always no since D-0363: a Product Admin has no session here. Kept for one release because older policies name it.';
-- The pages of the old console read the plans themselves. The new one goes through its functions only.
alter policy plans_read on public.plans using (false);
-- A term that ended stays ended when an organisation is suspended by hand and taken back.
create or replace function private.emergency_suspend(p_org_number text, p_suspend boolean, p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v public.entities; v_new text := case when p_suspend then 'suspended' else 'active' end;
begin
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then perform private.fail('reason_required'); end if;
  select * into v from public.entities where org_number::text = p_org_number for update;
  if v.id is null or p_suspend is null then perform private.fail('not_found'); end if;
  if v.status = 'deleted' then perform private.fail('organisation_deleted'); end if;
  update public.entities set status = v_new, suspended_at = case when p_suspend then now() end where id = v.id;
  update public.subscriptions set status = v_new where entity_id = v.id and status in ('active', 'suspended');
  perform private.audit(null, 'organisations.status_changed', 'entity', v.id::text,
    jsonb_build_object('before', v.status, 'after', v_new, 'reason', p_reason), null, 'system');
  perform private.audit(v.id, 'organisations.status_changed', 'entity', v.id::text,
    jsonb_build_object('before', v.status, 'after', v_new), null, 'system');
  return v_new;
end;
$$;
drop function public.platform_create_organisation(uuid, jsonb);
drop function public.platform_organisations();
drop function public.platform_set_organisation_status(uuid, uuid, text, text);
drop function public.platform_support_view(uuid, uuid, text);
drop function public.platform_upsert_plan(uuid, jsonb);
drop function private.require_product_admin();

create function private.create_organisation(p jsonb, p_admin uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid;
  v_org text := private.new_org_number();
  v_role uuid;
  v_location uuid;
  v_user uuid := gen_random_uuid();
  v_admin jsonb := coalesce(p -> 'admin', '{}'::jsonb);
  v_slug text := lower(btrim(coalesce(p ->> 'slug', '')));
  v_label record;
  v_template record;
  v_tz text := coalesce(nullif(p ->> 'time_zone', ''), 'Asia/Kolkata');
  v_result jsonb;
  v_start date;
  v_plan public.plans;
begin
  if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$' then perform private.fail('invalid_slug'); end if;
  if exists (select 1 from public.entities where slug = v_slug) then perform private.fail('slug_taken'); end if;
  if not private.valid_time_zone(v_tz) then perform private.fail('invalid_time_zone'); end if;
  select * into v_plan from public.plans where id = nullif(p ->> 'plan_id', '')::uuid and active;
  if v_plan.id is null then perform private.fail('invalid_plan'); end if;

  insert into public.entities (org_number, slug, name, location_word, location_word_plural,
    default_country, default_country_code, default_time_zone, default_time_format, default_date_format)
  values (v_org, v_slug, btrim(p ->> 'name'),
    coalesce(nullif(btrim(p ->> 'location_word'), ''), 'Location'),
    coalesce(nullif(btrim(p ->> 'location_word_plural'), ''), nullif(btrim(p ->> 'location_word'), '') || 's', 'Locations'),
    coalesce(nullif(p ->> 'country', ''), 'IN'), coalesce(nullif(p ->> 'country_code', ''), '+91'), v_tz,
    coalesce(nullif(p ->> 'time_format', ''), '12h'), coalesce(nullif(p ->> 'date_format', ''), 'ddd, DD MMM YYYY'))
  returning id into v_entity;

  v_start := coalesce(nullif(p ->> 'term_start', '')::date, private.today_of(v_entity));
  insert into public.subscriptions (entity_id, plan_id, plan_name, term_start, term_end)
  values (v_entity, v_plan.id, v_plan.name, v_start, coalesce(nullif(p ->> 'term_end', '')::date, (v_start + interval '1 month')::date - 1));
  perform private.check_term(v_start, nullif(p ->> 'term_end', '')::date);

  insert into public.roles (entity_id, name, tier, description)
  values (v_entity, 'Super admin', 1, 'Holds every permission in the organisation.') returning id into v_role;
  for v_template in select * from public.role_templates order by position loop
    with r as (
      insert into public.roles (entity_id, name, tier, template_key, description)
      values (v_entity, v_template.name, 2, v_template.key, v_template.description) returning id)
    insert into public.role_permissions (entity_id, role_id, permission_key)
    select v_entity, r.id, k from r, unnest(v_template.permissions) k;
  end loop;

  v_location := private.insert_location(v_entity, coalesce(p -> 'location', '{}'::jsonb));

  if not private.username_ok(lower(btrim(coalesce(v_admin ->> 'username', '')))) then perform private.fail('invalid_username'); end if;
  if exists (select 1 from public.users where lower(username) = lower(btrim(v_admin ->> 'username'))) then
    perform private.fail('username_taken');
  end if;
  if exists (select 1 from public.users where lower(email) = lower(btrim(v_admin ->> 'email')))
     or exists (select 1 from public.platform_admins pa where pa.active and pa.email = lower(btrim(v_admin ->> 'email'))) then perform private.fail('email_taken'); end if;
  insert into public.users (id, entity_id, username, full_name, email, phone, employee_id, role_id, status, last_location_id, force_password_reset)
  values (v_user, v_entity, lower(btrim(v_admin ->> 'username')), btrim(v_admin ->> 'full_name'), lower(btrim(v_admin ->> 'email')),
    private.clean_phone(v_admin ->> 'phone'), nullif(btrim(v_admin ->> 'employee_id'), ''), v_role, 'invited', v_location, true);
  insert into private.auth_provisioning (user_id, email) values (v_user, lower(btrim(v_admin ->> 'email')));

  for v_label in select * from jsonb_to_recordset(coalesce(p -> 'labels', '[]'::jsonb)) as x(key text, singular text, plural text) loop
    if not exists (select 1 from public.labels l where l.entity_id is null and l.key = v_label.key) then
      perform private.fail('unknown_label', v_label.key);
    end if;
    insert into public.labels (entity_id, key, singular, plural, updated_by)
    values (v_entity, v_label.key, btrim(v_label.singular), btrim(v_label.plural), null);
  end loop;

  v_result := jsonb_build_object('entity_id', v_entity, 'org_number', v_org, 'user_id', v_user, 'location_id', v_location);
  perform private.audit(v_entity, 'organisations.onboarded', 'entity', v_entity::text,
    jsonb_build_object('org_number', v_org, 'location_id', v_location, 'super_admin_user_id', v_user), null, 'product_admin', p_admin);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------- one change of the console
-- Answers the result of the same press done before, or null. Locks the organisation.
create function private.console_begin(p_secret text, p_session_hash text, p_client_event_id uuid, p_action text, p_org_number text,
  out admin uuid, out entity uuid, out prior jsonb)
language plpgsql
security definer
set search_path = ''
as $$
begin
  admin := private.console_writer(p_secret, p_session_hash);
  prior := private.receipt_get(null, p_client_event_id, p_action);
  if prior is not null or p_org_number is null then return; end if;
  select e.id into entity from public.entities e where e.org_number = p_org_number for update;
  if entity is null then perform private.fail('not_found'); end if;
  if (select e.status from public.entities e where e.id = entity) = 'deleted' then perform private.fail('organisation_deleted'); end if;
end;
$$;

create function public.console_organisations(p_secret text, p_session_hash text, p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_q text := lower(btrim(coalesce(p ->> 'q', '')));
  v_page int := greatest(coalesce((p ->> 'page')::int, 1), 1);
begin
  perform private.console_admin(p_secret, p_session_hash);
  return (
    with row as (
      select e.org_number, e.name, e.status, e.status = 'suspended' and e.suspended_at <= now() - interval '90 days' as deletable, c.plan_id, coalesce(c.plan_name, pl.name) as plan, x.term_start, x.term_end,
        (select max(s.term_end) from public.subscriptions s where s.entity_id = e.id and s.status in ('active', 'suspended') and s.term_start > x.term_end) as renewed_to,
        x.term_end - private.today_of(e.id) as days_left,
        (select max(y.paid_on) from public.payments y where y.entity_id = e.id and y.status = 'received') as last_payment,
        (select min(coalesce(s.term_start, s.started_at::date)) from public.subscriptions s where s.entity_id = e.id) as since
      from public.entities e
      left join lateral private.current_subscription(e.id) c on true
      left join public.plans pl on pl.id = c.plan_id
      cross join lateral (select coalesce(c.term_start, c.started_at::date) as term_start, coalesce(c.term_end, c.ends_at::date) as term_end) x
    ), hit as (
      select * from row r
      where (v_q = '' or position(v_q in lower(r.name)) > 0 or position(v_q in r.org_number) > 0)
        and case coalesce(p ->> 'status', '')
          when '' then r.status <> 'deleted' or v_q = r.org_number
          when 'deletable' then r.deletable
          else r.status = p ->> 'status' end
        and (coalesce(p ->> 'plan', '') = '' or r.plan = p ->> 'plan')
        and (not coalesce((p ->> 'ending')::boolean, false) or (r.days_left <= 30 and r.renewed_to is null))
    )
    select jsonb_build_object(
      'total', (select count(*) from hit), 'page', v_page, 'size', 50, 'deletable', (select count(*) from row r where r.deletable),
      'plans', coalesce((select jsonb_agg(distinct r.plan) filter (where r.plan is not null and r.status <> 'deleted') from row r), '[]'::jsonb),
      'rows', coalesce((select jsonb_agg(to_jsonb(h) - 'plan_id' - 'deletable' order by h.term_end nulls last, h.name, h.org_number)
        from (select * from hit order by term_end nulls last, name, org_number limit 50 offset (v_page - 1) * 50) h), '[]'::jsonb)));
end;
$$;

create function public.console_organisation(p_secret text, p_session_hash text, p_org_number text)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare e public.entities; c public.subscriptions; v_today date;
begin
  perform private.console_admin(p_secret, p_session_hash);
  select * into e from public.entities where org_number = p_org_number;
  if e.id is null then return null; end if;
  select * into c from private.current_subscription(e.id);
  v_today := private.today_of(e.id);
  return jsonb_build_object('org_number', e.org_number, 'name', e.name, 'status', e.status, 'suspended_at', e.suspended_at, 'today', v_today,
    'since', (select min(coalesce(s.term_start, s.started_at::date)) from public.subscriptions s where s.entity_id = e.id),
    'current', c.id, 'demo', exists (select 1 from private.app_config a where a.key = 'demo_organisation' and a.value = e.id::text),
    'last_end', (select max(s.term_end) from public.subscriptions s where s.entity_id = e.id and s.status in ('active', 'suspended')),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'plan', coalesce(s.plan_name, pl.name), 'plan_id', s.plan_id,
        'start', coalesce(s.term_start, s.started_at::date), 'end', coalesce(s.term_end, s.ends_at::date), 'status', s.status, 'price', pl.price_per_location_month, 'currency', pl.currency)
        order by coalesce(s.term_start, s.started_at::date) desc, s.created_at desc)
      from public.subscriptions s join public.plans pl on pl.id = s.plan_id where s.entity_id = e.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'paid_on', y.paid_on, 'amount', y.amount, 'currency', y.currency, 'reference', y.reference, 'plan', y.plan_name, 'status', y.status)
        order by y.paid_on desc, y.created_at desc) from public.payments y where y.entity_id = e.id), '[]'::jsonb),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name) order by pl.name) from public.plans pl where pl.active), '[]'::jsonb));
end;
$$;

-- Another plan from today: the running term ends yesterday, terms to come no longer count.
create function public.console_change_plan(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p_plan uuid, p_term_end date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare b record; c public.subscriptions; v_plan public.plans; v_today date; v_new uuid;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_change_plan', p_org_number);
  if b.prior is not null then return; end if;
  select * into v_plan from public.plans where id = p_plan and active;
  if v_plan.id is null then perform private.fail('invalid_plan'); end if;
  if p_term_end is null then perform private.fail('invalid_date'); end if;
  v_today := private.today_of(b.entity);
  perform private.check_term(v_today, p_term_end);
  select * into c from private.current_subscription(b.entity);
  if c.plan_id = p_plan then perform private.fail('same_plan'); end if;
  -- A term that would never count may not take a payment with it.
  if exists (select 1 from public.subscriptions s join public.payments y on y.subscription_id = s.id and y.status = 'received'
    where s.entity_id = b.entity and s.status in ('active', 'suspended') and coalesce(s.term_start, s.started_at::date) >= v_today) then perform private.fail('plan_change_paid'); end if;
  update public.subscriptions s set
      status = case when coalesce(s.term_start, s.started_at::date) < v_today then 'ended' else 'cancelled' end,
      plan_name = coalesce(s.plan_name, (select pl.name from public.plans pl where pl.id = s.plan_id)),
      term_start = coalesce(s.term_start, s.started_at::date),
      term_end = case when coalesce(s.term_start, s.started_at::date) < v_today then least(coalesce(s.term_end, s.ends_at::date, v_today - 1), v_today - 1) else s.term_end end
    where s.entity_id = b.entity and s.status in ('active', 'suspended')
      -- A term that was over before today stays what it was.
      and (s.id = c.id or coalesce(s.term_end, 'infinity'::date) >= v_today);
  insert into public.subscriptions (entity_id, plan_id, plan_name, term_start, term_end, status)
    select b.entity, v_plan.id, v_plan.name, v_today, p_term_end, case when e.status = 'suspended' then 'suspended' else 'active' end from public.entities e where e.id = b.entity
    returning id into v_new;
  perform private.console_log(b.admin, 'subscription.plan_changed', b.entity, jsonb_build_object('plan', v_plan.name, 'term_end', p_term_end));
  perform private.audit(b.entity, 'subscription.plan_changed', 'subscription', v_new::text, jsonb_build_object('plan', v_plan.name, 'term_end', p_term_end), null, 'product_admin', b.admin);
  perform private.receipt_put(null, p_client_event_id, 'console_change_plan', null);
end;
$$;

-- The next term on the same plan. A term without an end date gets the day before as its end.
create function public.console_add_term(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p_start date, p_end date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare b record; l public.subscriptions; v_new uuid; v_open uuid;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_add_term', p_org_number);
  if b.prior is not null then return; end if;
  if p_start is null or p_end is null then perform private.fail('invalid_date'); end if;
  perform private.check_term(p_start, p_end);
  select * into l from public.subscriptions s where s.entity_id = b.entity and s.status in ('active', 'suspended')
    order by coalesce(s.term_start, s.started_at::date) desc, s.created_at desc limit 1;
  if l.id is null then perform private.fail('no_plan'); end if;
  if p_start <= coalesce(l.term_end, l.ends_at::date, l.term_start, l.started_at::date) then perform private.fail('term_overlaps'); end if;
  if coalesce(l.term_end, l.ends_at::date) is null then v_open := l.id; end if;
  if l.term_end is null then
    update public.subscriptions s set plan_name = coalesce(s.plan_name, (select pl.name from public.plans pl where pl.id = s.plan_id)),
      term_start = coalesce(s.term_start, s.started_at::date), term_end = coalesce(s.ends_at::date, p_start - 1) where s.id = l.id;
  end if;
  insert into public.subscriptions (entity_id, plan_id, plan_name, term_start, term_end, status)
    select b.entity, pl.id, pl.name, p_start, p_end, case when e.status = 'suspended' then 'suspended' else 'active' end
    from public.plans pl, public.entities e where pl.id = l.plan_id and e.id = b.entity returning id into v_new;
  update public.subscriptions set ended_by = v_new where id = v_open;
  perform private.console_log(b.admin, 'subscription.term_added', b.entity, jsonb_build_object('term_start', p_start, 'term_end', p_end));
  perform private.audit(b.entity, 'subscription.term_added', 'subscription', v_new::text, jsonb_build_object('term_start', p_start, 'term_end', p_end), null, 'product_admin', b.admin);
  perform private.receipt_put(null, p_client_event_id, 'console_add_term', null);
end;
$$;

-- Takes back a term that was typed wrongly: the last one, and only while another one counts.
create function public.console_cancel_term(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p_term uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare b record; l uuid;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_cancel_term', p_org_number);
  if b.prior is not null then return; end if;
  p_reason := private.reason_of(p_reason);
  select s.id into l from public.subscriptions s where s.entity_id = b.entity and s.status in ('active', 'suspended')
    order by coalesce(s.term_start, s.started_at::date) desc, s.created_at desc limit 1;
  if l is distinct from p_term or (select count(*) from public.subscriptions s where s.entity_id = b.entity and s.status in ('active', 'suspended')) < 2 then
    perform private.fail('term_stays');
  end if;
  if exists (select 1 from public.payments y where y.subscription_id = p_term and y.status = 'received') then perform private.fail('term_is_paid'); end if;
  update public.subscriptions set status = 'cancelled' where id = p_term;
  update public.subscriptions set term_end = null, ended_by = null where ended_by = p_term and status in ('active', 'suspended');
  perform private.console_log(b.admin, 'subscription.term_cancelled', b.entity, jsonb_build_object('reason', p_reason));
  perform private.audit(b.entity, 'subscription.term_cancelled', 'subscription', p_term::text, '{}'::jsonb, null, 'product_admin', b.admin);
  perform private.receipt_put(null, p_client_event_id, 'console_cancel_term', null);
end;
$$;

create function public.console_record_payment(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare b record; s record; v_ref text := btrim(coalesce(p ->> 'reference', '')); v_on date := nullif(p ->> 'paid_on', '')::date; v_amount numeric := nullif(p ->> 'amount', '')::numeric; v_id uuid;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_record_payment', p_org_number);
  if b.prior is not null then return; end if;
  select x.id, coalesce(x.plan_name, pl.name) as plan into s from public.subscriptions x join public.plans pl on pl.id = x.plan_id
    where x.entity_id = b.entity and x.id = nullif(p ->> 'term', '')::uuid and x.status <> 'cancelled';
  if s.id is null then perform private.fail('no_plan'); end if;
  if v_on is null or v_on > private.today_of(b.entity) or v_on < date '2020-01-01' then perform private.fail('payment_date'); end if;
  if v_amount is null or v_amount <= 0 or v_amount >= 1e10 or v_amount <> round(v_amount, 2) then perform private.fail('payment_amount'); end if;
  if coalesce(p ->> 'currency', '') !~ '^[A-Z]{3}$' then perform private.fail('invalid_currency'); end if;
  if char_length(v_ref) not between 3 and 80 then perform private.fail('payment_reference'); end if;
  if private.looks_like_card(v_ref) then perform private.fail('payment_card'); end if;
  if exists (select 1 from public.payments y where y.entity_id = b.entity and y.status = 'received' and lower(btrim(y.reference)) = lower(v_ref)) then perform private.fail('payment_known'); end if;
  insert into public.payments (entity_id, subscription_id, plan_name, paid_on, amount, currency, reference)
    values (b.entity, s.id, s.plan, v_on, v_amount, p ->> 'currency', v_ref) returning id into v_id;
  perform private.console_log(b.admin, 'payment.recorded', b.entity, jsonb_build_object('payment', v_id, 'amount', v_amount, 'currency', p ->> 'currency', 'paid_on', v_on));
  perform private.audit(b.entity, 'payment.recorded', 'payment', v_id::text, jsonb_build_object('amount', v_amount, 'currency', p ->> 'currency', 'paid_on', v_on), null, 'product_admin', b.admin);
  perform private.receipt_put(null, p_client_event_id, 'console_record_payment', null);
end;
$$;

-- A payment typed wrongly is marked, never removed.
create function public.console_reverse_payment(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p_payment uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare b record;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_reverse_payment', p_org_number);
  if b.prior is not null then return; end if;
  p_reason := private.reason_of(p_reason);
  update public.payments set status = 'reversed' where id = p_payment and entity_id = b.entity and status = 'received';
  if not found then perform private.fail('not_found'); end if;
  perform private.console_log(b.admin, 'payment.reversed', b.entity, jsonb_build_object('payment', p_payment, 'reason', p_reason));
  perform private.audit(b.entity, 'payment.reversed', 'payment', p_payment::text, '{}'::jsonb, null, 'product_admin', b.admin);
  perform private.receipt_put(null, p_client_event_id, 'console_reverse_payment', null);
end;
$$;

create function public.console_set_status(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare b record; v_old text;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_set_status', p_org_number);
  if b.prior is not null then return; end if;
  if coalesce(p_status, '') not in ('active', 'suspended') then perform private.fail('invalid_status'); end if;
  p_reason := private.reason_of(p_reason);
  select e.status into v_old from public.entities e where e.id = b.entity;
  if v_old = p_status then return; end if;
  if v_old not in ('active', 'suspended') then perform private.fail('invalid_status'); end if;
  update public.entities set status = p_status, suspended_at = case when p_status = 'suspended' then now() end where id = b.entity;
  update public.subscriptions set status = p_status where entity_id = b.entity and status in ('active', 'suspended');
  perform private.console_log(b.admin, 'organisation.' || case p_status when 'active' then 'reactivated' else 'suspended' end, b.entity, jsonb_build_object('reason', p_reason));
  perform private.audit(b.entity, 'organisations.status_changed', 'entity', b.entity::text, jsonb_build_object('before', v_old, 'after', p_status), null, 'product_admin', b.admin);
  perform private.receipt_put(null, p_client_event_id, 'console_set_status', null);
end;
$$;

create function private.rescue_super_admin(p_org_number text, p_username text, p_admin uuid)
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
  update public.users set role_id = v_role, status = 'active', deactivated_at = null where id = u.id;
  perform private.audit(v_entity, 'users.super_admin_rescued', 'user', u.id::text,
    jsonb_build_object('before', jsonb_build_object('status', u.status, 'tier', v_tier), 'after', jsonb_build_object('status', 'active', 'tier', 1)), null,
    case when p_admin is null then 'system' else 'product_admin' end, p_admin);
  -- Old password, two-step app and devices go; the person proves the email address and starts afresh.
  perform private.restart_super_admin(u.id);
  return v_entity;
end;
$$;
-- The hand-run script of D-0261 stays for one release and does exactly the same.
create or replace function private.emergency_rescue(p_org_number text, p_username text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform private.rescue_super_admin(p_org_number, p_username, null);
  return 'ok';
end;
$$;

create function public.console_rescue_super_admin(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p_username text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare b record;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_rescue_super_admin', p_org_number);
  if b.prior is not null then return; end if;
  p_reason := private.reason_of(p_reason);
  perform private.rescue_super_admin(p_org_number, p_username, b.admin);
  perform private.console_log(b.admin, 'super_admin.rescued', b.entity, jsonb_build_object('reason', p_reason));
  perform private.receipt_put(null, p_client_event_id, 'console_rescue_super_admin', null);
end;
$$;

-- Read only, with a reason, and told to the organisation in its own audit trail (§10.1, §10.3).
create function public.console_support_view(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare b record; v_reason text; v_again boolean;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_support_view', p_org_number);
  v_reason := private.reason_of(p_reason);
  if b.prior is not null then
    if b.prior ->> 'org_number' is distinct from p_org_number then perform private.fail('client_event_id_reused'); end if;
    select e.id into b.entity from public.entities e where e.org_number = p_org_number;
  end if;
  -- The same press again, such as a reload, is one view for 5 minutes. After that it is a new one.
  v_again := (b.prior ->> 'at')::timestamptz > now() - interval '5 minutes';
  if v_again is not true then
    insert into public.platform_support_sessions (entity_id, admin_user_id, reason) values (b.entity, b.admin, v_reason);
    perform private.console_log(b.admin, 'support.accessed', b.entity, jsonb_build_object('reason', v_reason));
    perform private.audit(b.entity, 'support.accessed', 'entity', b.entity::text, jsonb_build_object('reason', v_reason), null, 'product_admin', b.admin);
    perform private.receipt_put(null, p_client_event_id, 'console_support_view', jsonb_build_object('org_number', p_org_number, 'at', now()));
  end if;
  return jsonb_build_object(
    'locations', coalesce((select jsonb_agg(jsonb_build_object('code', l.location_code, 'name', l.name, 'time_zone', l.time_zone,
        'counters', (select count(*) from public.counters c where c.location_id = l.id and c.deleted_at is null),
        'displays', (select count(*) from public.displays d where d.location_id = l.id and d.deleted_at is null)) order by l.location_code)
      from public.locations l where l.entity_id = b.entity and l.deleted_at is null), '[]'::jsonb),
    'users', (select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb) from (select u.status, count(*) n from public.users u where u.entity_id = b.entity group by u.status) x),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('name', r.name, 'tier', r.tier) order by r.tier, r.name) from public.roles r where r.entity_id = b.entity and r.deleted_at is null), '[]'::jsonb),
    'settings', coalesce((select jsonb_agg(jsonb_build_object('level', s.level, 'key', s.key, 'value', s.value) order by s.key, s.level) from public.settings s where s.entity_id = b.entity), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- plans and a new organisation
create function public.console_plans(p_secret text, p_session_hash text)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  perform private.console_admin(p_secret, p_session_hash);
  return coalesce((select jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name, 'price', pl.price_per_location_month, 'currency', pl.currency,
      'users', pl.included_users, 'counters', pl.included_counters, 'displays', pl.included_displays, 'ai', pl.ai_assistant, 'active', pl.active,
      'organisations', (select count(*) from public.entities e, lateral private.current_subscription(e.id) c where c.plan_id = pl.id)) order by pl.active desc, pl.name)
    from public.plans pl), '[]'::jsonb);
end;
$$;

create function public.console_save_plan(p_secret text, p_session_hash text, p_client_event_id uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare b record; v_id uuid := nullif(p ->> 'id', '')::uuid; v_name text := btrim(coalesce(p ->> 'name', '')); v_price numeric; v_n int[];
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_save_plan', null);
  if b.prior is not null then return; end if;
  if char_length(v_name) not between 1 and 60 then perform private.fail('invalid_name'); end if;
  if exists (select 1 from public.plans pl where lower(pl.name) = lower(v_name) and pl.id is distinct from v_id) then perform private.fail('plan_name_taken'); end if;
  if coalesce(p ->> 'currency', '') !~ '^[A-Z]{3}$' then perform private.fail('invalid_currency'); end if;
  begin
    v_price := (p ->> 'price')::numeric;
    v_n := array[(p ->> 'users')::int, (p ->> 'counters')::int, (p ->> 'displays')::int];
  exception when others then perform private.fail('plan_numbers');
  end;
  if v_price is null or v_price < 0 or v_price >= 1e10 or v_price <> round(v_price, 2) or array_position(v_n, null) is not null or 0 > any (v_n) or 100000 < any (v_n) then perform private.fail('plan_numbers'); end if;
  if v_id is null then
    insert into public.plans (name, price_per_location_month, currency, included_users, included_counters, included_displays, ai_assistant, active)
      values (v_name, v_price, p ->> 'currency', v_n[1], v_n[2], v_n[3], coalesce((p ->> 'ai')::boolean, false), true);
  else
    update public.plans set name = v_name, price_per_location_month = v_price, currency = p ->> 'currency', included_users = v_n[1], included_counters = v_n[2],
      included_displays = v_n[3], ai_assistant = coalesce((p ->> 'ai')::boolean, false), active = coalesce((p ->> 'active')::boolean, false) where id = v_id;
    if not found then perform private.fail('not_found'); end if;
  end if;
  perform private.console_log(b.admin, case when v_id is null then 'plan.added' else 'plan.changed' end, null, jsonb_build_object('plan', v_name, 'price', v_price, 'currency', p ->> 'currency',
    'included', v_n, 'active', v_id is null or coalesce((p ->> 'active')::boolean, false)));
  perform private.receipt_put(null, p_client_event_id, 'console_save_plan', null);
end;
$$;

create function public.console_create_organisation(p_secret text, p_session_hash text, p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare b record; r jsonb;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_create_organisation', null);
  if b.prior is not null then return b.prior; end if;
  r := private.create_organisation(p, b.admin);
  perform private.console_log(b.admin, 'organisation.added', (r ->> 'entity_id')::uuid);
  return private.receipt_put(null, p_client_event_id, 'console_create_organisation', jsonb_build_object('org_number', r ->> 'org_number'));
end;
$$;

-- ---------------------------------------------------------------- rights
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'private' and p.proname in ('today_of', 'current_subscription', 'check_term', 'looks_like_card', 'reason_of', 'create_organisation', 'console_begin', 'rescue_super_admin'))
       or (n.nspname = 'public' and p.proname in ('console_organisations', 'console_organisation', 'console_change_plan', 'console_add_term', 'console_cancel_term', 'console_record_payment',
         'console_reverse_payment', 'console_set_status', 'console_rescue_super_admin', 'console_support_view', 'console_plans', 'console_save_plan', 'console_create_organisation'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f::text like 'console_%' or f::text like 'public.console_%' then execute format('grant execute on function %s to anon', f); end if;
  end loop;
end;
$$;
