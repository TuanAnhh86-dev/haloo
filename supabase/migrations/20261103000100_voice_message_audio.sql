alter table public.message_attachments
  drop constraint if exists message_attachments_mime_type_allowed;

alter table public.message_attachments
  add constraint message_attachments_mime_type_allowed check (mime_type in (
    'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic',
    'video/mp4', 'video/webm', 'video/quicktime',
    'video/x-msvideo', 'video/x-matroska', 'video/x-ms-wmv',
    'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/webm',
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/rtf', 'text/rtf',
    'application/vnd.oasis.opendocument.text',
    'application/vnd.oasis.opendocument.spreadsheet',
    'application/vnd.oasis.opendocument.presentation',
    'application/x-7z-compressed', 'application/x-rar-compressed', 'application/vnd.rar',
    'text/plain', 'text/csv', 'application/zip', 'application/octet-stream'
  ));

update storage.buckets
set allowed_mime_types = case
  when allowed_mime_types is null then array['audio/webm']::text[]
  when 'audio/webm' = any(allowed_mime_types) then allowed_mime_types
  else array_append(allowed_mime_types, 'audio/webm')
end
where id = 'haloo-chat-attachments';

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
  attachment_folder_name text;
  attachment_relative_path text;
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
    attachment_folder_name := attachment_item ->> 'folder_name';
    attachment_relative_path := attachment_item ->> 'relative_path';
    total_attachment_size := total_attachment_size + attachment_size;

    if attachment_path is distinct from
      p_conversation_id::text || '/' || current_user_id::text || '/' ||
      p_client_message_id::text || '/' || attachment_id::text
      or attachment_name is null
      or pg_catalog.char_length(attachment_name) not between 1 and 255
      or attachment_size not between 1 and 26214400
      or total_attachment_size > 52428800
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
      or attachment_mime not in (
        'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic',
        'video/mp4', 'video/webm', 'video/quicktime',
        'video/x-msvideo', 'video/x-matroska', 'video/x-ms-wmv',
        'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/webm',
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
          and (
            object.owner_id = current_user_id::text
            or object.owner::text = current_user_id::text
            or pg_catalog.split_part(object.name, '/', 2) = current_user_id::text
          )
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
        and saved.folder_name is not distinct from attachment_folder_name
        and saved.relative_path is not distinct from attachment_relative_path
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

notify pgrst, 'reload schema';
