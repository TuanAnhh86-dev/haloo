-- Private, conversation-scoped message attachments.
-- The bucket is inspected before creation. A public bucket with this reserved
-- id is rejected so this migration never silently exposes or changes public data.

do $$
declare
  existing_bucket_id text;
  bucket_is_public boolean;
  matching_bucket_count integer;
begin
  select pg_catalog.count(*)
    into matching_bucket_count
  from storage.buckets as bucket
  where bucket.id = 'haloo-chat-attachments'
     or bucket.name = 'haloo-chat-attachments';

  if matching_bucket_count > 1 then
    raise exception 'Multiple Storage buckets match haloo-chat-attachments; review them before applying this migration';
  end if;

  select bucket.id, bucket.public
    into existing_bucket_id, bucket_is_public
  from storage.buckets as bucket
  where bucket.id = 'haloo-chat-attachments'
     or bucket.name = 'haloo-chat-attachments'
  limit 1;

  if found and existing_bucket_id <> 'haloo-chat-attachments' then
    raise exception 'A bucket named haloo-chat-attachments already exists with a different id; review it before applying this migration';
  end if;

  if found and bucket_is_public then
    raise exception 'Bucket haloo-chat-attachments already exists and is public; review it before applying this migration';
  end if;

  if found then
    update storage.buckets
    set name = 'haloo-chat-attachments',
        public = false,
        file_size_limit = 26214400,
        allowed_mime_types = array[
          'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic',
          'video/mp4', 'video/webm', 'video/quicktime',
          'video/x-msvideo', 'video/x-matroska', 'video/x-ms-wmv',
          'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg',
          'application/pdf', 'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-powerpoint',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'application/rtf', 'text/rtf',
          'application/vnd.oasis.opendocument.text',
          'application/vnd.oasis.opendocument.spreadsheet',
          'application/vnd.oasis.opendocument.presentation',
          'application/x-7z-compressed', 'application/x-rar-compressed', 'application/vnd.rar',
          'text/plain', 'text/csv', 'application/zip', 'application/octet-stream'
        ]
    where id = 'haloo-chat-attachments';
  else
    insert into storage.buckets (
      id,
      name,
      public,
      file_size_limit,
      allowed_mime_types
    )
    values (
      'haloo-chat-attachments',
      'haloo-chat-attachments',
      false,
      26214400,
      array[
        'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic',
        'video/mp4', 'video/webm', 'video/quicktime',
        'video/x-msvideo', 'video/x-matroska', 'video/x-ms-wmv',
        'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg',
        'application/pdf', 'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/rtf', 'text/rtf',
        'application/vnd.oasis.opendocument.text',
        'application/vnd.oasis.opendocument.spreadsheet',
        'application/vnd.oasis.opendocument.presentation',
        'application/x-7z-compressed', 'application/x-rar-compressed', 'application/vnd.rar',
        'text/plain', 'text/csv', 'application/zip', 'application/octet-stream'
      ]
    );
  end if;
end;
$$;

alter table public.messages
  drop constraint messages_body_length;

alter table public.messages
  add constraint messages_body_length check (
    pg_catalog.char_length(pg_catalog.btrim(body)) between 0 and 10000
  );

create table public.message_attachments (
  id uuid primary key,
  conversation_id uuid not null,
  message_id uuid not null,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  sort_order smallint not null,
  file_name text not null,
  file_size bigint not null,
  mime_type text not null,
  storage_path text not null unique,
  file_kind text not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint message_attachments_message_fk
    foreign key (conversation_id, message_id)
    references public.messages (conversation_id, id) on delete cascade,
  constraint message_attachments_sender_member_fk
    foreign key (conversation_id, sender_id)
    references public.conversation_members (conversation_id, user_id) on delete cascade,
  constraint message_attachments_file_name_length
    check (pg_catalog.char_length(file_name) between 1 and 255),
  constraint message_attachments_sort_order_range
    check (sort_order between 0 and 9),
  constraint message_attachments_message_order_unique
    unique (conversation_id, message_id, sort_order),
  constraint message_attachments_file_size_limit
    check (file_size between 1 and 26214400),
  constraint message_attachments_mime_type_allowed check (mime_type in (
    'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic',
    'video/mp4', 'video/webm', 'video/quicktime',
    'video/x-msvideo', 'video/x-matroska', 'video/x-ms-wmv',
    'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg',
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/rtf', 'text/rtf',
    'application/vnd.oasis.opendocument.text',
    'application/vnd.oasis.opendocument.spreadsheet',
    'application/vnd.oasis.opendocument.presentation',
    'application/x-7z-compressed', 'application/x-rar-compressed', 'application/vnd.rar',
    'text/plain', 'text/csv', 'application/zip', 'application/octet-stream'
  )),
  constraint message_attachments_file_kind_allowed
    check (
      file_kind in ('image', 'video', 'document', 'file')
      and (file_kind <> 'image' or mime_type like 'image/%')
      and (file_kind <> 'video' or mime_type like 'video/%')
      and (file_kind <> 'document' or mime_type in (
        'application/pdf', 'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/rtf', 'text/rtf',
        'application/vnd.oasis.opendocument.text',
        'application/vnd.oasis.opendocument.spreadsheet',
        'application/vnd.oasis.opendocument.presentation'
      ))
    )
);

create index message_attachments_conversation_message_idx
  on public.message_attachments (conversation_id, message_id);

alter table public.message_attachments enable row level security;
revoke all on table public.message_attachments from anon, authenticated;
grant select, insert on public.message_attachments to authenticated;

create policy message_attachments_read_members
  on public.message_attachments
  for select
  to authenticated
  using ((select private.is_conversation_member(conversation_id)));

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
        and message.client_message_id is not null
        and message_attachments.storage_path =
          message.conversation_id::text || '/' || (select auth.uid())::text || '/' ||
          message.client_message_id::text || '/' || message_attachments.id::text
    )
    and exists (
      select 1
      from storage.objects as object
      where object.bucket_id = 'haloo-chat-attachments'
        and object.name = message_attachments.storage_path
        and object.owner_id = (select auth.uid())::text
    )
  );

create or replace function private.chat_attachment_path_conversation_id(object_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when pg_catalog.split_part(object_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then pg_catalog.split_part(object_name, '/', 1)::uuid
    else null
  end;
$$;

create or replace function private.can_access_chat_attachment_path(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    private.is_conversation_member(
      private.chat_attachment_path_conversation_id(object_name)
    ),
    false
  );
$$;

revoke all on function private.chat_attachment_path_conversation_id(text)
  from public, anon, authenticated;
revoke all on function private.can_access_chat_attachment_path(text)
  from public, anon, authenticated;
grant execute on function private.chat_attachment_path_conversation_id(text)
  to authenticated;
grant execute on function private.can_access_chat_attachment_path(text)
  to authenticated;

drop policy if exists haloo_chat_attachments_read_members on storage.objects;
create policy haloo_chat_attachments_read_members
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'haloo-chat-attachments'
    and private.can_access_chat_attachment_path(name)
  );

drop policy if exists haloo_chat_attachments_upload_sender on storage.objects;
create policy haloo_chat_attachments_upload_sender
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'haloo-chat-attachments'
    and private.can_access_chat_attachment_path(name)
    and pg_catalog.split_part(name, '/', 2) = (select auth.uid())::text
    and pg_catalog.split_part(name, '/', 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and pg_catalog.split_part(name, '/', 4) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and pg_catalog.array_length(storage.foldername(name), 1) = 3
  );

drop policy if exists haloo_chat_attachments_delete_sender on storage.objects;
create policy haloo_chat_attachments_delete_sender
  on storage.objects
  for delete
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
  );

create or replace function public.create_message_with_attachments(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_body text,
  p_attachments jsonb
)
returns jsonb
language plpgsql
security invoker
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
  attachment_count integer := 0;
  total_attachment_size bigint := 0;
  result_attachments jsonb;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_client_message_id is null
    or p_conversation_id is null
    or p_attachments is null
    or pg_catalog.jsonb_typeof(p_attachments) <> 'array'
    or pg_catalog.jsonb_array_length(p_attachments) not between 1 and 10
    or pg_catalog.char_length(coalesce(p_body, '')) > 10000
    or (
      pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body, ''))) = 0
      and pg_catalog.jsonb_array_length(p_attachments) = 0
    ) then
    raise exception 'Invalid chat message or attachments' using errcode = '22023';
  end if;

  insert into public.messages (
    conversation_id,
    sender_id,
    client_message_id,
    body
  )
  values (
    p_conversation_id,
    current_user_id,
    p_client_message_id,
    coalesce(p_body, '')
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
    total_attachment_size := total_attachment_size + attachment_size;

    if attachment_path is distinct from
      p_conversation_id::text || '/' || current_user_id::text || '/' ||
      p_client_message_id::text || '/' || attachment_id::text
      or attachment_name is null
      or pg_catalog.char_length(attachment_name) not between 1 and 255
      or attachment_size not between 1 and 26214400
      or total_attachment_size > 52428800
      or attachment_mime not in (
        'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic',
        'video/mp4', 'video/webm', 'video/quicktime',
        'video/x-msvideo', 'video/x-matroska', 'video/x-ms-wmv',
        'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg',
        'application/pdf', 'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/rtf', 'text/rtf',
        'application/vnd.oasis.opendocument.text',
        'application/vnd.oasis.opendocument.spreadsheet',
        'application/vnd.oasis.opendocument.presentation',
        'application/x-7z-compressed', 'application/x-rar-compressed', 'application/vnd.rar',
        'text/plain', 'text/csv', 'application/zip', 'application/octet-stream'
      )
      or attachment_kind not in ('image', 'video', 'document', 'file')
      or (attachment_kind = 'image' and attachment_mime not like 'image/%')
      or (attachment_kind = 'video' and attachment_mime not like 'video/%')
      or (attachment_kind = 'document' and attachment_mime not in (
        'application/pdf', 'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/rtf', 'text/rtf',
        'application/vnd.oasis.opendocument.text',
        'application/vnd.oasis.opendocument.spreadsheet',
        'application/vnd.oasis.opendocument.presentation'
      ))
      or not exists (
        select 1
        from storage.objects as object
        where object.bucket_id = 'haloo-chat-attachments'
          and object.name = attachment_path
          and object.owner_id = current_user_id::text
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
      file_kind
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
      attachment_kind
    )
    on conflict (id) do nothing;

    if not exists (
      select 1
      from public.message_attachments as saved
      where saved.id = attachment_id
        and saved.conversation_id = p_conversation_id
        and saved.message_id = message_row.id
        and saved.sender_id = current_user_id
        and saved.sort_order = attachment_count
        and saved.file_name = attachment_name
        and saved.file_size = attachment_size
        and saved.mime_type = attachment_mime
        and saved.storage_path = attachment_path
        and saved.file_kind = attachment_kind
    ) then
      raise exception 'Attachment metadata does not match the uploaded object' using errcode = '22023';
    end if;

    attachment_count := attachment_count + 1;
  end loop;

  if (
    select pg_catalog.count(*)
    from public.message_attachments as saved
    where saved.conversation_id = p_conversation_id
      and saved.message_id = message_row.id
  ) <> attachment_count then
    raise exception 'Attachment retry does not match the original message' using errcode = '22023';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(saved)), '[]'::jsonb)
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

revoke all on function public.create_message_with_attachments(uuid, uuid, text, jsonb)
  from public, anon;
grant execute on function public.create_message_with_attachments(uuid, uuid, text, jsonb)
  to authenticated;
