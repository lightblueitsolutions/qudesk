-- The heavy files of the app (D-0401, D-0403): the built-in voice and the TV app. Everybody may
-- read them, as a TV has no sign-in. No policy lets anybody write: only the app's own server
-- can, for the workflow "App files" on `main` (D-0402). Skipped where Storage is not installed
-- (local tests).
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') and to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('app-files', 'app-files', true, 20971520, array['application/octet-stream', 'application/vnd.android.package-archive'])
    on conflict (id) do nothing;
  end if;
end;
$$;
