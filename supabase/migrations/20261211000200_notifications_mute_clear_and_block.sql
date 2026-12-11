-- 1. Add per-member mute expiration and per-member conversation clear timestamp.
alter table public.conversation_members
  add column if not exists muted_until timestamptz,
  add column if not exists cleared_at timestamptz;

grant update (last_read_at, muted_until, cleared_at)
  on public.conversation_members
  to authenticated;

-- Update unread count RPC so cleared messages are never counted as unread.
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
   and m.created_at > greatest(
     coalesce(cm.last_read_at, '-infinity'::timestamptz),
     coalesce(cm.cleared_at, '-infinity'::timestamptz)
   )
  where cm.user_id = current_user_id
    and cm.conversation_id = any(p_conversation_ids)
  group by cm.conversation_id;
end;
$$;

revoke all on function public.get_unread_message_counts(uuid[]) from public, anon;
grant execute on function public.get_unread_message_counts(uuid[]) to authenticated;

-- 2. Blocked users table for 1-1 direct conversations.
create table if not exists public.blocked_users (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null
    references public.profiles (id) on delete cascade,
  blocked_id uuid not null
    references public.profiles (id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  constraint blocked_users_no_self check (blocker_id <> blocked_id),
  constraint blocked_users_unique_pair unique (blocker_id, blocked_id)
);

create index if not exists blocked_users_blocker_idx
  on public.blocked_users (blocker_id);

create index if not exists blocked_users_blocked_idx
  on public.blocked_users (blocked_id);

alter table public.blocked_users enable row level security;

revoke all on table public.blocked_users from anon, authenticated;
grant select, insert, delete on table public.blocked_users to authenticated;

drop policy if exists blocked_users_read_involved on public.blocked_users;
create policy blocked_users_read_involved
  on public.blocked_users
  for select
  to authenticated
  using (
    blocker_id = (select auth.uid())
    or blocked_id = (select auth.uid())
  );

drop policy if exists blocked_users_insert_self on public.blocked_users;
create policy blocked_users_insert_self
  on public.blocked_users
  for insert
  to authenticated
  with check (
    blocker_id = (select auth.uid())
    and blocked_id <> (select auth.uid())
  );

drop policy if exists blocked_users_delete_self on public.blocked_users;
create policy blocked_users_delete_self
  on public.blocked_users
  for delete
  to authenticated
  using (blocker_id = (select auth.uid()));

do $$
begin
  alter publication supabase_realtime add table public.blocked_users;
exception
  when duplicate_object then null;
end
$$;

-- 3. Helper functions to check block relationships.
create or replace function private.is_user_blocked_between(user_a uuid, user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when user_a is null or user_b is null then false
    else exists (
      select 1
      from public.blocked_users as b
      where (b.blocker_id = user_a and b.blocked_id = user_b)
         or (b.blocker_id = user_b and b.blocked_id = user_a)
    )
  end;
$$;

revoke all on function private.is_user_blocked_between(uuid, uuid) from public, anon;
grant execute on function private.is_user_blocked_between(uuid, uuid) to authenticated;

create or replace function private.is_direct_conversation_blocked(
  target_conversation_id uuid,
  actor_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversations as c
    where c.id = target_conversation_id
      and c.kind = 'direct'
      and c.direct_user_low is not null
      and c.direct_user_high is not null
      and (actor_id = c.direct_user_low or actor_id = c.direct_user_high)
      and private.is_user_blocked_between(c.direct_user_low, c.direct_user_high)
  );
$$;

revoke all on function private.is_direct_conversation_blocked(uuid, uuid) from public, anon;
grant execute on function private.is_direct_conversation_blocked(uuid, uuid) to authenticated;

-- 4. Enforce block checks on messages, attachments RPC, and call signaling.
drop policy if exists messages_insert_as_member on public.messages;
create policy messages_insert_as_member
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
    and not (select private.is_direct_conversation_blocked(conversation_id, (select auth.uid())))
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

  if message_row.id is null then
    select *
      into message_row
    from public.messages existing
    where existing.conversation_id = p_conversation_id
      and existing.sender_id = current_user_id
      and existing.client_message_id = p_client_message_id;

    if message_row.id is null then
      raise exception 'Failed to create or locate message' using errcode = '22023';
    end if;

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
    attachment_id := nullif(attachment_item ->> 'id', '')::uuid;
    attachment_name := nullif(pg_catalog.btrim(attachment_item ->> 'file_name'), '');
    attachment_size := (attachment_item ->> 'file_size')::bigint;
    attachment_mime := pg_catalog.lower(nullif(pg_catalog.btrim(attachment_item ->> 'mime_type'), ''));
    attachment_kind := attachment_item ->> 'file_kind';
    attachment_path := nullif(pg_catalog.btrim(attachment_item ->> 'storage_path'), '');
    attachment_folder_name := nullif(pg_catalog.btrim(attachment_item ->> 'folder_name'), '');
    attachment_relative_path := nullif(pg_catalog.btrim(attachment_item ->> 'relative_path'), '');

    if attachment_id is null
      or attachment_name is null
      or pg_catalog.char_length(attachment_name) > 255
      or attachment_size is null
      or attachment_mime is null
      or attachment_kind not in ('image', 'video', 'document', 'file')
      or attachment_path is null
      or (attachment_folder_name is not null and pg_catalog.char_length(attachment_folder_name) > 255)
      or (attachment_relative_path is not null and (
        pg_catalog.char_length(attachment_relative_path) > 512
        or attachment_relative_path like '/%'
        or attachment_relative_path ~ '(^|/)\.\.(/|$)'
      )) then
      raise exception 'Invalid attachment metadata' using errcode = '22023';
    end if;

    is_cloudinary_video := (
      attachment_kind = 'video'
      and attachment_path ~ '^https://res\.cloudinary\.com/[^/\s]+/video/upload/'
      and pg_catalog.char_length(attachment_path) between 1 and 1024
    );

    if is_cloudinary_video then
      if attachment_size < 1 or attachment_size > 209715200 then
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
      relative_path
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
      attachment_relative_path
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

revoke all on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid) from public, anon;
grant execute on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid) to authenticated;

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
      and not private.is_user_blocked_between(
        (select auth.uid()),
        pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
      )
      else false
    end
  );

notify pgrst, 'reload schema';
