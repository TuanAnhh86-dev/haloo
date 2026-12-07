-- 1. Tighten user-call:<targetUserId> broadcast policy so signals can only be sent
--    between users who share at least one conversation in public.conversation_members.
create or replace function private.shares_conversation_with(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversation_members as mine
    join public.conversation_members as target
      on target.conversation_id = mine.conversation_id
    where mine.user_id = (select auth.uid())
      and target.user_id = target_user_id
  );
$$;

revoke all on function private.shares_conversation_with(uuid) from public, anon;
grant execute on function private.shares_conversation_with(uuid) to authenticated;

drop policy if exists user_call_send_signals on realtime.messages;
create policy user_call_send_signals
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and case
      when realtime.topic() ~* '^user-call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.shares_conversation_with(
        pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
      )
      else false
    end
  );

-- 2. Patch RLS policies & search_path regressions from 20261103000100_voice_message_audio.sql.
drop policy if exists haloo_chat_attachments_update_sender on storage.objects;
create policy haloo_chat_attachments_update_sender
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'haloo-chat-attachments'
    and private.can_access_chat_attachment_path(name)
    and pg_catalog.split_part(name, '/', 2) = (select auth.uid())::text
    and not exists (
      select 1
      from public.message_attachments as attachment
      where attachment.storage_path = name
    )
  )
  with check (
    bucket_id = 'haloo-chat-attachments'
    and private.can_access_chat_attachment_path(name)
    and pg_catalog.split_part(name, '/', 2) = (select auth.uid())::text
    and not exists (
      select 1
      from public.message_attachments as attachment
      where attachment.storage_path = name
    )
  );

drop policy if exists message_attachments_insert_sender on public.message_attachments;
create policy message_attachments_insert_sender
  on public.message_attachments
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
    and exists (
      select 1
      from public.messages as message
      where message.id = message_attachments.message_id
        and message.conversation_id = message_attachments.conversation_id
        and message.sender_id = (select auth.uid())
        and message.recalled_at is null
    )
    and exists (
      select 1
      from storage.objects as object
      where object.bucket_id = 'haloo-chat-attachments'
        and object.name = message_attachments.storage_path
        and object.owner_id = (select auth.uid())::text
    )
  );

create or replace function public.create_message_with_attachments(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_body text,
  p_attachments jsonb
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.create_message_with_attachments(p_conversation_id, p_client_message_id, p_body, p_attachments, null);
$$;

revoke all on function public.create_message_with_attachments(uuid, uuid, text, jsonb)
  from public, anon;
grant execute on function public.create_message_with_attachments(uuid, uuid, text, jsonb)
  to authenticated;

-- 3. Batch unread message counting RPC to eliminate N+1 queries on conversation list load.
create or replace function public.get_unread_message_counts(p_conversation_ids uuid[])
returns table (
  conversation_id uuid,
  unread_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_ids is null or pg_catalog.cardinality(p_conversation_ids) = 0 then
    return;
  end if;

  return query
  select
    cm.conversation_id,
    pg_catalog.count(m.id)::bigint as unread_count
  from public.conversation_members as cm
  left join public.messages as m
    on m.conversation_id = cm.conversation_id
   and m.sender_id <> current_user_id
   and (cm.last_read_at is null or m.created_at > cm.last_read_at)
  where cm.user_id = current_user_id
    and cm.conversation_id = any(p_conversation_ids)
  group by cm.conversation_id;
end;
$$;

revoke all on function public.get_unread_message_counts(uuid[]) from public, anon;
grant execute on function public.get_unread_message_counts(uuid[]) to authenticated;

notify pgrst, 'reload schema';
