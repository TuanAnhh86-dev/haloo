-- 1. Support soft-dissolving groups so members receive a notice, lose the chat composer,
--    and see a leave-group button before final cleanup; keep newly created groups at top.

alter table public.conversations
  add column if not exists dissolved_at timestamptz,
  add column if not exists dissolved_by uuid references public.profiles (id) on delete set null;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'conversations'
  ) then
    alter publication supabase_realtime add table public.conversations;
  end if;
end;
$$;

-- 2. Initialize last_message_at on newly created groups so they sort at the top immediately.
create or replace function public.create_group_conversation(
  group_name text,
  member_ids uuid[],
  group_avatar_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  new_conversation_id uuid;
  clean_name text;
  candidate_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  clean_name := nullif(pg_catalog.btrim(group_name), '');
  if clean_name is null then
    clean_name := 'Nhóm trò chuyện';
  end if;

  insert into public.conversations (
    kind,
    created_by,
    title,
    avatar_url,
    last_message_at
  )
  values (
    'group',
    current_user_id,
    clean_name,
    group_avatar_url,
    pg_catalog.now()
  )
  returning id into new_conversation_id;

  insert into public.conversation_members (conversation_id, user_id, role)
  values (new_conversation_id, current_user_id, 'admin')
  on conflict (conversation_id, user_id) do nothing;

  if member_ids is not null then
    foreach candidate_id in array member_ids loop
      if candidate_id is not null and candidate_id <> current_user_id and exists (
        select 1 from public.profiles where id = candidate_id
      ) then
        insert into public.conversation_members (conversation_id, user_id, role)
        values (new_conversation_id, candidate_id, 'member')
        on conflict (conversation_id, user_id) do nothing;
      end if;
    end loop;
  end if;

  return new_conversation_id;
end;
$$;

-- 3. Soft-dissolve group for creator, notify remaining members, and remove creator immediately.
create or replace function public.delete_group_conversation(
  p_conversation_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  member_role text;
  target_kind text;
  target_created_by uuid;
  target_dissolved_at timestamptz;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_conversation_id is null then
    raise exception 'Conversation ID is required' using errcode = '22023';
  end if;

  select cm.role
  into member_role
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id = current_user_id;

  if member_role is null then
    raise exception 'Not a member of this conversation' using errcode = '42501';
  end if;

  select c.kind, c.created_by, c.dissolved_at
  into target_kind, target_created_by, target_dissolved_at
  from public.conversations c
  where c.id = p_conversation_id
  for update;

  if not found or target_kind is distinct from 'group' then
    raise exception 'Only group conversations can be dissolved' using errcode = '22023';
  end if;

  if not (
    target_created_by = current_user_id
    or (target_created_by is null and member_role = 'admin')
  ) then
    raise exception 'Only the group creator can dissolve this group' using errcode = '42501';
  end if;

  if target_dissolved_at is null then
    update public.conversations
    set dissolved_at = pg_catalog.now(),
        dissolved_by = current_user_id
    where id = p_conversation_id;

    insert into public.messages (
      conversation_id,
      sender_id,
      client_message_id,
      body
    )
    values (
      p_conversation_id,
      current_user_id,
      pg_catalog.gen_random_uuid(),
      '🚫 Nhóm đã bị giải tán'
    );
  end if;

  delete from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = current_user_id;

  if not exists (
    select 1
    from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
  ) then
    delete from public.conversations
    where id = p_conversation_id;
  end if;
end;
$$;

-- 4. Allow members to leave (including after dissolution) and clean up empty dissolved groups.
create or replace function public.leave_group_conversation(
  p_conversation_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  member_role text;
  target_kind text;
  target_created_by uuid;
  target_dissolved_at timestamptz;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_conversation_id is null then
    raise exception 'Conversation ID is required' using errcode = '22023';
  end if;

  select cm.role
  into member_role
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id = current_user_id;

  if member_role is null then
    raise exception 'Not a member of this conversation' using errcode = '42501';
  end if;

  select c.kind, c.created_by, c.dissolved_at
  into target_kind, target_created_by, target_dissolved_at
  from public.conversations c
  where c.id = p_conversation_id
  for update;

  if not found or target_kind is distinct from 'group' then
    raise exception 'Only group conversations can be left' using errcode = '22023';
  end if;

  if target_created_by = current_user_id and target_dissolved_at is null then
    raise exception 'Group creator must dissolve the group instead of leaving' using errcode = '42501';
  end if;

  delete from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = current_user_id;

  if target_dissolved_at is not null and not exists (
    select 1
    from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
  ) then
    delete from public.conversations
    where id = p_conversation_id;
  end if;
end;
$$;

-- 5. Enforce dissolved-group restrictions on inserts & profile edits.
drop policy if exists messages_insert_as_member on public.messages;
create policy messages_insert_as_member
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
    and exists (
      select 1
      from public.conversations as conversation
      where conversation.id = messages.conversation_id
        and conversation.dissolved_at is null
    )
  );

create or replace function public.create_message_with_attachments(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_body text,
  p_attachments jsonb,
  p_reply_to_message_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  message_row public.messages;
  attachment_item jsonb;
  attachment_id uuid;
  attachment_name text;
  attachment_size bigint;
  attachment_mime text;
  attachment_kind text;
  attachment_path text;
  attachment_folder_name text;
  attachment_relative_path text;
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

  insert into public.messages (
    conversation_id,
    sender_id,
    client_message_id,
    body,
    reply_to_message_id
  )
  values (
    p_conversation_id,
    current_user_id,
    p_client_message_id,
    coalesce(p_body, ''),
    p_reply_to_message_id
  )
  on conflict (conversation_id, sender_id, client_message_id)
    where client_message_id is not null
    do nothing
  returning * into message_row;

  if not found then
    select message.*
      into message_row
    from public.messages as message
    where message.conversation_id = p_conversation_id
      and message.sender_id = current_user_id
      and message.client_message_id = p_client_message_id;

    if not found or message_row.body is distinct from coalesce(p_body, '') then
      raise exception 'Idempotency key does not match the original message' using errcode = '22023';
    end if;
  end if;

  for attachment_item in
    select value from pg_catalog.jsonb_array_elements(p_attachments)
  loop
    attachment_id := (attachment_item ->> 'id')::uuid;
    attachment_name := attachment_item ->> 'file_name';
    attachment_size := (attachment_item ->> 'file_size')::bigint;
    attachment_mime := attachment_item ->> 'mime_type';
    attachment_kind := attachment_item ->> 'file_kind';
    attachment_path := attachment_item ->> 'storage_path';
    attachment_folder_name := attachment_item ->> 'folder_name';
    attachment_relative_path := attachment_item ->> 'relative_path';
    total_attachment_size := total_attachment_size + attachment_size;

    if attachment_path is distinct from
      p_conversation_id::text || '/' || current_user_id::text || '/' ||
      p_client_message_id::text || '/' || attachment_id::text
      or attachment_name is null
      or pg_catalog.char_length(attachment_name) not between 1 and 255
      or attachment_size not between 1 and 52428800
      or total_attachment_size > 104857600
      or ((attachment_folder_name is null) <> (attachment_relative_path is null))
      or (attachment_folder_name is not null and (
        pg_catalog.char_length(attachment_folder_name) not between 1 and 255
        or attachment_folder_name in ('.', '..')
        or pg_catalog.strpos(attachment_folder_name, '/') > 0
        or pg_catalog.strpos(attachment_folder_name, E'\\') > 0
        or pg_catalog.char_length(attachment_relative_path) not between 1 and 1024
        or attachment_relative_path like '/%'
        or attachment_relative_path ~ '(^|/)\.{1,2}(/|$)'
        or pg_catalog.strpos(attachment_relative_path, E'\\') > 0
      ))
      or attachment_mime is null
      or pg_catalog.char_length(attachment_mime) not between 1 and 255
      or attachment_kind not in ('image', 'video', 'document', 'file')
      or not exists (
        select 1
        from storage.objects as object
        where object.bucket_id = 'haloo-chat-attachments'
          and object.name = attachment_path
      ) then
      raise exception 'Attachment upload is missing or invalid' using errcode = '22023';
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
      relative_path
    )
    values (
      attachment_id,
      p_conversation_id,
      message_row.id,
      current_user_id,
      attachment_count,
      attachment_name,
      attachment_size,
      attachment_mime,
      attachment_path,
      attachment_kind,
      attachment_folder_name,
      attachment_relative_path
    )
    on conflict (id) do update set
      message_id = excluded.message_id,
      sort_order = excluded.sort_order;

    attachment_count := attachment_count + 1;
  end loop;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(saved) order by saved.sort_order asc), '[]'::jsonb)
    into result_attachments
  from public.message_attachments as saved
  where saved.conversation_id = p_conversation_id
    and saved.message_id = message_row.id;

  return pg_catalog.jsonb_build_object(
    'message', pg_catalog.to_jsonb(message_row),
    'attachments', result_attachments
  );
end;
$$;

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
  conversation_dissolved_at timestamptz;
  current_user_role text;
  clean_title text;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select conversation.kind, conversation.dissolved_at, member.role
    into conversation_kind, conversation_dissolved_at, current_user_role
  from public.conversations as conversation
  join public.conversation_members as member
    on member.conversation_id = conversation.id
  where conversation.id = p_conversation_id
    and member.user_id = current_user_id;

  if not found then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;

  if conversation_kind <> 'group' then
    raise exception 'Only group profiles can be edited' using errcode = '42501';
  end if;

  if conversation_dissolved_at is not null then
    raise exception 'Group conversation has been dissolved' using errcode = '42501';
  end if;

  if current_user_role <> 'admin' then
    raise exception 'Only group admins can edit the group profile' using errcode = '42501';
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

revoke all on function public.create_group_conversation(text, uuid[], text) from public, anon;
grant execute on function public.create_group_conversation(text, uuid[], text) to authenticated;

revoke all on function public.delete_group_conversation(uuid) from public;
grant execute on function public.delete_group_conversation(uuid) to authenticated;

revoke all on function public.leave_group_conversation(uuid) from public;
grant execute on function public.leave_group_conversation(uuid) to authenticated;

revoke all on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid) from public, anon;
grant execute on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid) to authenticated;

revoke all on function public.update_conversation_profile(uuid, text, text, boolean) from public, anon;
grant execute on function public.update_conversation_profile(uuid, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
