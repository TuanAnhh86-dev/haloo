alter table public.conversations
  add column if not exists avatar_path text;

create table if not exists public.conversation_preferences (
  conversation_id uuid not null
    references public.conversations (id) on delete cascade,
  user_id uuid not null
    references public.profiles (id) on delete cascade,
  theme text not null default 'blue',
  emoji text not null default '👍',
  nickname text,
  muted boolean not null default false,
  avatar_path text,
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (conversation_id, user_id),
  constraint conversation_preferences_theme_valid
    check (theme in ('blue', 'purple', 'green', 'orange', 'pink')),
  constraint conversation_preferences_emoji_length
    check (pg_catalog.char_length(emoji) between 1 and 8),
  constraint conversation_preferences_nickname_length
    check (nickname is null or pg_catalog.char_length(pg_catalog.btrim(nickname)) between 1 and 40)
);

alter table public.conversation_preferences enable row level security;
revoke all on table public.conversation_preferences from anon, authenticated;
grant select, insert, update on table public.conversation_preferences to authenticated;

create policy conversation_preferences_read_self
  on public.conversation_preferences
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
  );

create policy conversation_preferences_insert_self
  on public.conversation_preferences
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
  );

create policy conversation_preferences_update_self
  on public.conversation_preferences
  for update
  to authenticated
  using (
    user_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
  )
  with check (
    user_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
  );

create or replace function public.update_conversation_profile(
  p_conversation_id uuid,
  p_title text default null,
  p_avatar_path text default null,
  p_clear_avatar boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  conversation_kind text;
  clean_title text;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select conversation.kind
    into conversation_kind
  from public.conversations as conversation
  where conversation.id = p_conversation_id
    and private.is_conversation_member(conversation.id);

  if not found then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;

  if conversation_kind <> 'group' then
    raise exception 'Only group profiles can be edited' using errcode = '42501';
  end if;

  if p_title is not null then
    clean_title := pg_catalog.btrim(p_title);
    if pg_catalog.char_length(clean_title) not between 2 and 80 then
      raise exception 'Invalid conversation title' using errcode = '22023';
    end if;
  end if;

  if p_avatar_path is not null and not exists (
    select 1
    from storage.objects as object
    where object.bucket_id = 'haloo-chat-attachments'
      and object.name = p_avatar_path
      and pg_catalog.split_part(object.name, '/', 1) = p_conversation_id::text
      and pg_catalog.split_part(object.name, '/', 2) = current_user_id::text
  ) then
    raise exception 'Conversation image is unavailable' using errcode = '22023';
  end if;

  update public.conversations
  set title = coalesce(clean_title, title),
      avatar_path = case
        when p_clear_avatar then null
        when p_avatar_path is not null then p_avatar_path
        else avatar_path
      end
  where id = p_conversation_id;
end;
$$;

revoke all on function public.update_conversation_profile(uuid, text, text, boolean)
  from public, anon;
grant execute on function public.update_conversation_profile(uuid, text, text, boolean)
  to authenticated;

drop policy if exists haloo_chat_avatar_upload_member on storage.objects;
create policy haloo_chat_avatar_upload_member
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'haloo-chat-attachments'
    and private.is_conversation_member(
      private.chat_attachment_path_conversation_id(name)
    )
    and pg_catalog.split_part(name, '/', 2) = (select auth.uid())::text
    and pg_catalog.array_length(storage.foldername(name), 1) = 3
  );

drop policy if exists haloo_chat_avatar_update_member on storage.objects;
create policy haloo_chat_avatar_update_member
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'haloo-chat-attachments'
    and private.is_conversation_member(
      private.chat_attachment_path_conversation_id(name)
    )
    and pg_catalog.split_part(name, '/', 2) = (select auth.uid())::text
  )
  with check (
    bucket_id = 'haloo-chat-attachments'
    and private.is_conversation_member(
      private.chat_attachment_path_conversation_id(name)
    )
    and pg_catalog.split_part(name, '/', 2) = (select auth.uid())::text
  );

drop policy if exists chat_call_members_receive_signals on realtime.messages;
create policy chat_call_members_receive_signals
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.topic() ~* '^chat-call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and private.is_conversation_member(
      pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
    )
  );

drop policy if exists chat_call_members_send_signals on realtime.messages;
create policy chat_call_members_send_signals
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.topic() ~* '^chat-call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and private.is_conversation_member(
      pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
    )
  );

notify pgrst, 'reload schema';
