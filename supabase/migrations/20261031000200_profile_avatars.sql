insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'haloo-profile-avatars',
  'haloo-profile-avatars',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do nothing;

create policy haloo_profile_avatars_read_authenticated
  on storage.objects for select to authenticated
  using (bucket_id = 'haloo-profile-avatars');

create policy haloo_profile_avatars_insert_self
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'haloo-profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy haloo_profile_avatars_delete_self
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'haloo-profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
