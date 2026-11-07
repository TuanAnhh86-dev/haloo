-- 1. Ràng buộc MIME type, kích thước và phân loại tệp đính kèm (hỗ trợ mọi loại tệp, tối đa 50 tệp và 50MB mỗi tệp)
alter table public.message_attachments
  drop constraint if exists message_attachments_mime_type_allowed;

alter table public.message_attachments
  add constraint message_attachments_mime_type_allowed
  check (pg_catalog.char_length(mime_type) between 1 and 255);

alter table public.message_attachments
  drop constraint if exists message_attachments_file_kind_allowed;

alter table public.message_attachments
  add constraint message_attachments_file_kind_allowed
  check (file_kind in ('image', 'video', 'document', 'file'));

alter table public.message_attachments
  drop constraint if exists message_attachments_file_size_limit;

alter table public.message_attachments
  add constraint message_attachments_file_size_limit check (file_size between 1 and 52428800);

alter table public.message_attachments
  drop constraint if exists message_attachments_sort_order_range;

alter table public.message_attachments
  add constraint message_attachments_sort_order_range check (sort_order between 0 and 100);

-- 2. Cấu hình Storage Bucket không giới hạn MIME type
update storage.buckets
set allowed_mime_types = null,
    file_size_limit = 52428800
where id = 'haloo-chat-attachments';

-- 3. Quyền cập nhật file trong Storage cho phép ghi đè khi gửi lại / chuyển tiếp
drop policy if exists haloo_chat_attachments_update_sender on storage.objects;
create policy haloo_chat_attachments_update_sender
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'haloo-chat-attachments'
    and pg_catalog.split_part(name, '/', 2) = (select auth.uid())::text
  )
  with check (
    bucket_id = 'haloo-chat-attachments'
    and pg_catalog.split_part(name, '/', 2) = (select auth.uid())::text
  );

-- 4. Quyền thêm bản ghi tệp đính kèm khi chuyển tiếp tin nhắn
drop policy if exists message_attachments_insert_sender on public.message_attachments;
create policy message_attachments_insert_sender
  on public.message_attachments
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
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
    )
  );

-- 5. Hàm RPC lưu tin nhắn và tệp đính kèm với quyền SECURITY DEFINER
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
    where member.conversation_id = p_conversation_id
      and member.user_id = current_user_id
  ) then
    raise exception 'You are not a member of this conversation' using errcode = '42501';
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

create or replace function public.create_message_with_attachments(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_body text,
  p_attachments jsonb
)
returns jsonb
language sql
security definer
as $$
  select public.create_message_with_attachments(p_conversation_id, p_client_message_id, p_body, p_attachments, null);
$$;

revoke all on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid)
  from public, anon;
grant execute on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid)
  to authenticated;

revoke all on function public.create_message_with_attachments(uuid, uuid, text, jsonb)
  from public, anon;
grant execute on function public.create_message_with_attachments(uuid, uuid, text, jsonb)
  to authenticated;

notify pgrst, 'reload schema';
