-- v6.1 §12.1 (D-0207): every table with an updated_at column keeps it current through
-- private.set_updated_at(). 40 tables had the column but no trigger, so their updated_at
-- stayed at the insert time. The append-only logs (events, audit_logs) never change and are
-- left out. A database test keeps every future table in line.
do $$
declare r record;
begin
  for r in
    select c.table_schema s, c.table_name t
    from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
    where c.column_name = 'updated_at' and c.table_schema in ('public', 'private')
      and (c.table_schema, c.table_name) not in (('public', 'events'), ('public', 'audit_logs'))
      and not exists (
        select 1 from pg_trigger tg
        join pg_class k on k.oid = tg.tgrelid join pg_namespace n on n.oid = k.relnamespace
        where n.nspname = c.table_schema and k.relname = c.table_name and not tg.tgisinternal
          and tg.tgfoid = 'private.set_updated_at'::regproc)
  loop
    execute format('create trigger %I before update on %I.%I for each row execute function private.set_updated_at()',
      r.t || '_updated_at', r.s, r.t);
  end loop;
end;
$$;
