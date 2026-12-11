-- Pictures captured with a takeoff (3D and top-down Google Earth views), shown beside the
-- proposed quantities when an administrator approves them.
-- Private bucket: path is <district id>/<asset id>/<hash>.<ext>.
-- Administrators write; a district's users (and administrators) read their district's pictures.
insert into storage.buckets (id, name, public) values ('takeoff-images', 'takeoff-images', false)
on conflict (id) do nothing;

do $$
begin
  -- Size and type limits where the storage schema supports them (Supabase, not the local stub).
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    execute $q$update storage.buckets set file_size_limit = 3000000, allowed_mime_types = array['image/jpeg','image/png','image/webp'] where id = 'takeoff-images'$q$;
  end if;
end $$;

create or replace function public.dfp_can_read_takeoff_image(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.dfp_is_admin() or exists (
    select 1 from public.districts d
    where d.id::text = (storage.foldername(p_name))[1] and public.dfp_can_read_district(d.id)
  ), false);
$$;
revoke execute on function public.dfp_can_read_takeoff_image(text) from anon, public;
grant execute on function public.dfp_can_read_takeoff_image(text) to authenticated;

drop policy if exists "takeoff images: read" on storage.objects;
create policy "takeoff images: read" on storage.objects for select to authenticated
  using (bucket_id = 'takeoff-images' and public.dfp_can_read_takeoff_image(name));
drop policy if exists "takeoff images: admin insert" on storage.objects;
create policy "takeoff images: admin insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'takeoff-images' and public.dfp_is_admin());
drop policy if exists "takeoff images: admin update" on storage.objects;
create policy "takeoff images: admin update" on storage.objects for update to authenticated
  using (bucket_id = 'takeoff-images' and public.dfp_is_admin())
  with check (bucket_id = 'takeoff-images' and public.dfp_is_admin());
drop policy if exists "takeoff images: admin delete" on storage.objects;
create policy "takeoff images: admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'takeoff-images' and public.dfp_is_admin());
