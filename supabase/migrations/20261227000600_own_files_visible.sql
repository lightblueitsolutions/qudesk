-- Uploaded files (D-0268). Storage removes a file only when the person may also see its record,
-- and there was no rule for seeing. Whoever may add and remove the files of their organisation's
-- folder may now see the records of that same folder, so a replaced logo or recording is removed.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') and to_regclass('storage.buckets') is not null then
    execute $p$create policy brand_tenant_select on storage.objects for select to authenticated
      using (bucket_id = 'brand' and (storage.foldername(name))[1] = (select private.current_entity_id())::text
             and (select private.has_permission('locations.manage')))$p$;
    execute $p$create policy voice_tenant_select on storage.objects for select to authenticated
      using (bucket_id = 'voice' and (storage.foldername(name))[1] = (select private.current_entity_id())::text
             and (select private.has_permission('displays.manage')))$p$;
  end if;
end;
$$;
