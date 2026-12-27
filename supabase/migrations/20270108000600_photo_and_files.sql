-- ---------------------------------------------------------------- the profile photo (v8.1 §7.2, D-0465)
-- A member of staff's own small picture. It is kept in the database, not in the public file store, because it shows a person.
create table public.user_photos (
  user_id uuid primary key references public.users (id) on delete cascade,
  entity_id uuid not null references public.entities (id),
  photo bytea not null check (octet_length(photo) between 100 and 150000 and substr(photo, 1, 3) = '\xffd8ff'::bytea),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.user_photos is 'Profile photos: square JPEG, made small on the device. users.avatar_path holds the version, new with every photo.';
create index user_photos_entity_idx on public.user_photos (entity_id, user_id);
alter table public.user_photos enable row level security;
create policy user_photos_own on public.user_photos for select to authenticated
  using (entity_id = (select private.current_entity_id()) and user_id = (select auth.uid()));
create trigger user_photos_updated_at before update on public.user_photos for each row execute function private.set_updated_at();
revoke all on public.user_photos from anon, authenticated;
grant select on public.user_photos to authenticated;

/** Saves (base64 of a JPEG) or removes (null) the caller's own photo. */
create function public.save_my_photo(p_client_event_id uuid, p_photo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); v_uid uuid := (select auth.uid()); v_prior jsonb; v_photo bytea; v_version uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_my_photo');
  if v_prior is not null then return v_prior; end if;
  if p_photo is null then
    delete from public.user_photos where user_id = v_uid;
  else
    if char_length(p_photo) <= 210000 then
      begin v_photo := decode(p_photo, 'base64'); exception when others then v_photo := null; end;
    end if;
    if v_photo is null or octet_length(v_photo) not between 100 and 150000 or substr(v_photo, 1, 3) <> '\xffd8ff'::bytea then perform private.fail('invalid_photo', 'photo'); end if;
    insert into public.user_photos (user_id, entity_id, photo) values (v_uid, v_entity, v_photo) on conflict (user_id) do update set photo = excluded.photo;
    v_version := gen_random_uuid();
  end if;
  update public.users set avatar_path = v_version where id = v_uid;
  perform private.audit(v_entity, case when p_photo is null then 'users.photo_removed' else 'users.photo_changed' end, 'user', v_uid::text, '{}', null);
  return private.receipt_put(v_entity, p_client_event_id, 'save_my_photo', jsonb_build_object('version', v_version));
end;
$$;
/** The caller's own photo as base64, or null. */
create function public.my_photo() returns text language sql stable security definer set search_path = '' as $$
  select translate(encode(p.photo, 'base64'), E'\n', '') from public.user_photos p
  where p.user_id = (select auth.uid()) and p.entity_id = (select private.current_entity_id())
$$;
/** The picture of someone who left goes at once. */
create function private.photo_leaves() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.user_photos where user_id = new.id;
  new.avatar_path := null;
  return new;
end;
$$;
create trigger users_photo_leaves before update of status on public.users for each row
  when (new.status = 'deactivated' and new.avatar_path is not null) execute function private.photo_leaves();
revoke all on function private.photo_leaves() from public;
revoke all on function public.save_my_photo(uuid, text), public.my_photo() from public, anon;
grant execute on function public.save_my_photo(uuid, text), public.my_photo() to authenticated;

-- ---------------------------------------------------------------- uploads nobody uses (D-0466)
-- A logo or a recorded voice is written to the audit trail when it is put to use. One that was only uploaded, or whose removal
-- failed, is removed a day later. Files from before this rule are left alone.
insert into private.app_config (key, value) values ('uploads_checked_from', now()::text) on conflict (key) do nothing;

create function public.job_unused_files() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if to_regclass('storage.objects') is null then return '[]'; end if;
  execute $q$
    select coalesce(jsonb_agg(jsonb_build_object('bucket', f.bucket_id, 'name', f.name)), '[]') from (
      select o.bucket_id, o.name from storage.objects o
      where o.bucket_id in ('brand', 'voice') and o.created_at < now() - interval '1 day'
        and o.created_at > (select c.value::timestamptz from private.app_config c where c.key = 'uploads_checked_from')
        and exists (select 1 from public.entities e where e.id::text = split_part(o.name, '/', 1))
        and not exists (select 1 from public.entities e where e.logo_path = o.name)
        and not exists (select 1 from public.locations l where l.logo_path = o.name)
        and not exists (select 1 from public.voice_clips v where v.storage_path = o.name and v.deleted_at is null)
      order by o.created_at limit 100) f $q$ into v;
  return v;
end;
$$;
/** The files are gone: one line per organisation in its audit trail. */
create function public.job_unused_files_done(p_files jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.audit(e.id, 'files.unused_removed', 'file', null, jsonb_build_object('files', n.files), null)
  from (select split_part(f ->> 'name', '/', 1) as folder, count(*) as files from jsonb_array_elements(p_files) f group by 1) n
  join public.entities e on e.id::text = n.folder;
end;
$$;
revoke all on function public.job_unused_files(), public.job_unused_files_done(jsonb) from public, anon, authenticated;
grant execute on function public.job_unused_files(), public.job_unused_files_done(jsonb) to service_role;
