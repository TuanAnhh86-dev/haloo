-- ============================================================================
-- Migration: UI/UX & Realtime Fixes
-- 1. public.message_attachments.transcript (saved live voice-to-text metadata)
-- 2. public.create_message_with_attachments reads attachment.transcript
-- 3. public.get_unread_mention_conversation_ids(uuid[]) for sidebar '@' badge
-- 4. Safe RLS policies on realtime.messages for chat-typing:<uuid> broadcast
-- 5. Force PostgREST schema cache reload (`notify pgrst, 'reload schema'`)
-- ============================================================================

-- 1. Voice transcript column on message_attachments
alter table public.message_attachments
  add column if not exists transcript text;

-- 2. Update create_message_with_attachments so optional attachment.transcript persists
drop function if exists public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid, boolean, boolean, boolean);

create or replace function public.create_message_with_attachments(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_body text,
  p_attachments jsonb,
  p_reply_to_message_id uuid default null,
  p_is_spoiler boolean default false,
  p_is_silent boolean default false,
  p_is_view_once boolean default false,
  p_mentions uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  message_row public.messages;
  resolved_mentions uuid[];
  attachment_item jsonb;
  attachment_id uuid;
  attachment_name text;
  attachment_size bigint;
  attachment_mime text;
  attachment_kind text;
  attachment_path text;
  attachment_folder_name text;
  attachment_relative_path text;
  attachment_transcript text;
  is_cloudinary_video boolean;
  attachment_count integer := 0;
  total_attachment_size bigint := 0;
  result_attachments jsonb;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not exists (
    select 1
    from public.conversation_members as member
    join public.conversations as conversation
      on conversation.id = member.conversation_id
    where member.conversation_id = p_conversation_id
      and member.user_id = current_user_id
      and conversation.dissolved_at is null
  ) then
    raise exception 'You are not a member of this conversation or it was dissolved' using errcode = '42501';
  end if;

  if (select private.is_direct_conversation_blocked(p_conversation_id, current_user_id)) then
    raise exception 'Conversation is blocked' using errcode = '42501';
  end if;

  if p_client_message_id is null
    or p_conversation_id is null
    or p_attachments is null
    or pg_catalog.jsonb_typeof(p_attachments) <> 'array'
    or pg_catalog.jsonb_array_length(p_attachments) not between 1 and 50
    or pg_catalog.char_length(coalesce(p_body, '')) > 10000
    or (
      pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body, ''))) = 0
      and pg_catalog.jsonb_array_length(p_attachments) = 0
    ) then
    raise exception 'Invalid chat message or attachments' using errcode = '22023';
  end if;

  if p_reply_to_message_id is not null and not exists (
    select 1
    from public.messages original
    where original.id = p_reply_to_message_id
      and original.conversation_id = p_conversation_id
      and original.recalled_at is null
  ) then
    raise exception 'Reply target is unavailable' using errcode = '22023';
  end if;

  if p_mentions is not null then
    select coalesce(pg_catalog.array_agg(distinct cm.user_id), '{}'::uuid[])
      into resolved_mentions
    from public.conversation_members as cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = any(p_mentions)
      and cm.user_id <> current_user_id;
  end if;

  insert into public.messages (
    conversation_id,
    sender_id,
    client_message_id,
    body,
    reply_to_message_id,
    is_spoiler,
    is_silent,
    is_view_once,
    mentions
  )
  values (
    p_conversation_id,
    current_user_id,
    p_client_message_id,
    coalesce(p_body, ''),
    p_reply_to_message_id,
    case when coalesce(p_is_view_once, false) then false else coalesce(p_is_spoiler, false) end,
    coalesce(p_is_silent, false),
    coalesce(p_is_view_once, false),
    case
      when resolved_mentions is not null and pg_catalog.cardinality(resolved_mentions) > 0 then resolved_mentions
      else null
    end
  )
  on conflict (conversation_id, sender_id, client_message_id)
    where client_message_id is not null
    do nothing
  returning * into message_row;

  if message_row.id is null then
    select *
      into message_row
    from public.messages existing
    where existing.conversation_id = p_conversation_id
      and existing.sender_id = current_user_id
      and existing.client_message_id = p_client_message_id;

    select coalesce(
      pg_catalog.jsonb_agg(pg_catalog.to_jsonb(saved) order by saved.sort_order asc),
      '[]'::jsonb
    )
      into result_attachments
    from public.message_attachments as saved
    where saved.message_id = message_row.id;

    return pg_catalog.jsonb_build_object(
      'message', pg_catalog.to_jsonb(message_row),
      'attachments', result_attachments
    );
  end if;

  for attachment_item in
    select value from pg_catalog.jsonb_array_elements(p_attachments)
  loop
    attachment_id := (attachment_item ->> 'id')::uuid;
    attachment_name := nullif(pg_catalog.btrim(coalesce(attachment_item ->> 'file_name', '')), '');
    attachment_size := (attachment_item ->> 'file_size')::bigint;
    attachment_mime := coalesce(nullif(pg_catalog.btrim(coalesce(attachment_item ->> 'mime_type', '')), ''), 'application/octet-stream');
    attachment_kind := attachment_item ->> 'file_kind';
    attachment_path := attachment_item ->> 'storage_path';
    attachment_folder_name := nullif(pg_catalog.btrim(coalesce(attachment_item ->> 'folder_name', '')), '');
    attachment_relative_path := nullif(pg_catalog.btrim(coalesce(attachment_item ->> 'relative_path', '')), '');
    attachment_transcript := pg_catalog.left(
      nullif(pg_catalog.btrim(coalesce(attachment_item ->> 'transcript', '')), ''),
      10000
    );
    is_cloudinary_video :=
      attachment_kind = 'video'
      and attachment_path ~* '^https://res\.cloudinary\.com/[a-z0-9_-]+/video/upload/';

    if attachment_id is null
      or attachment_name is null
      or pg_catalog.char_length(attachment_name) > 255
      or attachment_size is null
      or pg_catalog.char_length(attachment_mime) > 120
      or attachment_kind not in ('image', 'video', 'audio', 'document', 'file')
      or attachment_path is null
      or (attachment_folder_name is not null and pg_catalog.char_length(attachment_folder_name) > 255)
      or (attachment_relative_path is not null and (
        pg_catalog.char_length(attachment_relative_path) > 512
        or attachment_relative_path like '/%'
        or attachment_relative_path like '%..%'
      )) then
      raise exception 'Invalid attachment metadata' using errcode = '22023';
    end if;

    if is_cloudinary_video then
      if attachment_size < 1 or attachment_size > 104857600 then
        raise exception 'Video attachment exceeds size limit' using errcode = '22023';
      end if;
    else
      if attachment_size < 1 or attachment_size > 52428800 then
        raise exception 'Attachment exceeds size limit' using errcode = '22023';
      end if;
      if attachment_path <> pg_catalog.concat(
        p_conversation_id::text, '/', current_user_id::text, '/', p_client_message_id::text, '/', attachment_id::text
      ) then
        raise exception 'Invalid attachment storage path' using errcode = '22023';
      end if;
      if not exists (
        select 1
        from storage.objects as object
        where object.bucket_id = 'haloo-chat-attachments'
          and object.name = attachment_path
          and object.owner_id = current_user_id::text
      ) then
        raise exception 'Uploaded attachment object was not found' using errcode = '42501';
      end if;
    end if;

    attachment_count := attachment_count + 1;
    total_attachment_size := total_attachment_size + attachment_size;
    if total_attachment_size > 262144000 then
      raise exception 'Message attachments exceed total size limit' using errcode = '22023';
    end if;

    insert into public.message_attachments (
      id,
      conversation_id,
      message_id,
      sender_id,
      sort_order,
      file_name,
      file_size,
      mime_type,
      storage_path,
      file_kind,
      folder_name,
      relative_path,
      transcript
    )
    values (
      attachment_id,
      p_conversation_id,
      message_row.id,
      current_user_id,
      coalesce((attachment_item ->> 'sort_order')::integer, attachment_count - 1),
      attachment_name,
      attachment_size,
      attachment_mime,
      attachment_path,
      attachment_kind,
      attachment_folder_name,
      attachment_relative_path,
      case when attachment_kind = 'audio' then attachment_transcript else null end
    );
  end loop;

  select coalesce(
    pg_catalog.jsonb_agg(pg_catalog.to_jsonb(saved) order by saved.sort_order asc),
    '[]'::jsonb
  )
    into result_attachments
  from public.message_attachments as saved
  where saved.message_id = message_row.id;

  return pg_catalog.jsonb_build_object(
    'message', pg_catalog.to_jsonb(message_row),
    'attachments', result_attachments
  );
end;
$$;

revoke all on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid, boolean, boolean, boolean, uuid[])
  from public, anon;
grant execute on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid, boolean, boolean, boolean, uuid[])
  to authenticated;

-- 3. Unread Mention Conversation IDs RPC (sidebar '@' badge)
create or replace function public.get_unread_mention_conversation_ids(p_conversation_ids uuid[])
returns table (
  conversation_id uuid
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
  select distinct cm.conversation_id
  from public.conversation_members as cm
  join public.messages as m
    on m.conversation_id = cm.conversation_id
   and m.sender_id <> current_user_id
   and m.recalled_at is null
   and (m.expires_at is null or m.expires_at > pg_catalog.now())
   and (cm.last_read_at is null or m.created_at > cm.last_read_at)
   and m.mentions is not null
   and current_user_id = any(m.mentions)
  where cm.user_id = current_user_id
    and cm.conversation_id = any(p_conversation_ids);
end;
$$;

revoke all on function public.get_unread_mention_conversation_ids(uuid[]) from public, anon;
grant execute on function public.get_unread_mention_conversation_ids(uuid[]) to authenticated;

-- 4. Safe Realtime RLS Helpers for chat-typing:<uuid> (prevents cross-policy uuid cast errors)
create or replace function private.can_access_chat_typing_topic(
  topic_name text,
  check_blocked boolean default false
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_conversation_id uuid;
begin
  if current_user_id is null or topic_name is null then
    return false;
  end if;

  if topic_name !~* '^chat-typing:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;

  target_conversation_id := pg_catalog.split_part(topic_name, ':', 2)::uuid;

  if not exists (
    select 1
    from public.conversation_members as cm
    where cm.conversation_id = target_conversation_id
      and cm.user_id = current_user_id
  ) then
    return false;
  end if;

  if check_blocked and private.is_direct_conversation_blocked(target_conversation_id, current_user_id) then
    return false;
  end if;

  return true;
end;
$$;

revoke all on function private.can_access_chat_typing_topic(text, boolean) from public, anon;
grant execute on function private.can_access_chat_typing_topic(text, boolean) to authenticated;

drop policy if exists chat_typing_members_receive on realtime.messages;
create policy chat_typing_members_receive
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and (select private.can_access_chat_typing_topic(realtime.topic(), false))
  );

drop policy if exists chat_typing_members_send on realtime.messages;
create policy chat_typing_members_send
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and (select private.can_access_chat_typing_topic(realtime.topic(), true))
  );

-- 5. Reload PostgREST schema cache cleanly so new RPCs/columns resolve immediately
notify pgrst, 'reload schema';
