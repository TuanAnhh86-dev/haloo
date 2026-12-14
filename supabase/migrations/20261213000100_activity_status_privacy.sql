alter table public.profiles
  add column if not exists show_activity_status boolean not null default true;

grant update (show_activity_status) on public.profiles to authenticated;

drop policy if exists user_presence_read_self_and_conversation_members on public.user_presence;
drop policy if exists user_presence_read_self_and_visible_conversation_members on public.user_presence;
create policy user_presence_read_self_and_visible_conversation_members
  on public.user_presence
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (
      exists (
        select 1
        from public.conversation_members as viewer
        join public.conversation_members as subject
          on subject.conversation_id = viewer.conversation_id
        where viewer.user_id = (select auth.uid())
          and subject.user_id = user_presence.user_id
      )
      and exists (
        select 1
        from public.profiles as subject_profile
        where subject_profile.id = user_presence.user_id
          and subject_profile.show_activity_status
      )
    )
  );

drop policy if exists haloo_presence_listen on realtime.messages;
create policy haloo_presence_listen
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.topic() like 'haloo:presence:%'
    and realtime.messages.extension = 'presence'
    and (
      realtime.topic() = 'haloo:presence:' || (select auth.uid())::text
      or (
        exists (
          select 1
          from public.conversation_members as viewer
          join public.conversation_members as subject
            on subject.conversation_id = viewer.conversation_id
          where viewer.user_id = (select auth.uid())
            and subject.user_id::text = pg_catalog.substr(realtime.topic(), 16)
        )
        and exists (
          select 1
          from public.profiles as subject_profile
          where subject_profile.id::text = pg_catalog.substr(realtime.topic(), 16)
            and subject_profile.show_activity_status
        )
      )
    )
  );

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end;
$$;

notify pgrst, 'reload schema';
