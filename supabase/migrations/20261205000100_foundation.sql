-- Foundation: schemas, default privileges and shared trigger functions.
--
-- Security model (spec 06 §1.5, 07 §3.6):
--   * Tenant tables live in `public`. Signed-in users may only SELECT, and row-level
--     security limits every read to their own organisation (and locations).
--   * There are no INSERT/UPDATE/DELETE grants for signed-in users on business tables.
--     Every write goes through a `security definer` function that checks permission,
--     validates, writes, audits and broadcasts in one transaction.
--   * Helper functions used by policies live in `private`, which is not exposed by the
--     Data API.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, anon, service_role;

-- Nothing is granted by default: every table and function grant is explicit.
-- Postgres grants EXECUTE on new functions to PUBLIC unless the role-wide default is
-- revoked (a schema-scoped revoke alone does not remove it).
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from public, anon, authenticated;
alter default privileges in schema public revoke all on sequences from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

-- updated_at maintenance.
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Append-only guard for the event log and the audit log (spec 06 §1.4, 07 §3.8).
-- Fires for every role, including the table owner.
create or replace function private.forbid_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, tg_op
    using errcode = '42501';
end;
$$;

-- Errors raised by QuDesk functions carry a stable code the app maps to a message.
-- Format: 'QD:<code>' in the message, SQLSTATE P0001.
create or replace function private.fail(code text, detail text default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'QD:%', code using detail = coalesce(detail, ''), errcode = 'P0001';
end;
$$;
