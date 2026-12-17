-- Slash commands (/spoiler, /silent, /schedule), scheduled_messages dispatch,
-- and per-conversation keyword particle effects.

alter table public.messages
  add column if not exists is_spoiler boolean not null default false,
  add column if not exists is_silent boolean not null default false;

drop function if exists public.create_message_with_attachments(uuid, uuid, text, jsonb);
drop function if exists public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid);

create or replace function public.create_message_with_attachments(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_body text,
  p_attachments jsonb,
  p_reply_to_message_id uuid default null,
  p_is_spoiler boolean default false,
  p_is_silent boolean default false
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
    reply_to_message_id,
    is_spoiler,
    is_silent
  )
  values (
    p_conversation_id,
    current_user_id,
    p_client_message_id,
    coalesce(p_body, ''),
    p_reply_to_message_id,
    coalesce(p_is_spoiler, false),
    coalesce(p_is_silent, false)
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

revoke all on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid, boolean, boolean)
  from public, anon;
grant execute on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid, boolean, boolean)
  to authenticated;

drop function if exists public.create_voice_message_with_duration(uuid, uuid, text, jsonb, uuid, integer);

create or replace function public.create_voice_message_with_duration(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_body text,
  p_attachments jsonb,
  p_reply_to_message_id uuid,
  p_audio_duration_seconds integer,
  p_is_spoiler boolean default false,
  p_is_silent boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  message_result jsonb;
  target_message_id uuid;
  target_attachment_id uuid;
  result_attachments jsonb;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_audio_duration_seconds is null or p_audio_duration_seconds < 0 then
    raise exception 'Invalid audio duration' using errcode = '22023';
  end if;

  message_result := public.create_message_with_attachments(
    p_conversation_id,
    p_client_message_id,
    p_body,
    p_attachments,
    p_reply_to_message_id,
    p_is_spoiler,
    p_is_silent
  );
  target_message_id := (message_result -> 'message' ->> 'id')::uuid;

  select (item.value ->> 'id')::uuid
    into target_attachment_id
  from pg_catalog.jsonb_array_elements(p_attachments) as item(value)
  where item.value ->> 'mime_type' like 'audio/%'
  order by (item.value ->> 'sort_order')::integer nulls first
  limit 1;

  if target_attachment_id is null then
    raise exception 'Voice message has no audio attachment' using errcode = '22023';
  end if;

  update public.message_attachments as attachment
  set duration_seconds = p_audio_duration_seconds
  where attachment.id = target_attachment_id
    and attachment.message_id = target_message_id
    and attachment.sender_id = current_user_id
    and attachment.mime_type like 'audio/%';

  if not found then
    raise exception 'Voice attachment is unavailable' using errcode = '22023';
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(pg_catalog.to_jsonb(saved) order by saved.sort_order asc),
    '[]'::jsonb
  )
    into result_attachments
  from public.message_attachments as saved
  where saved.message_id = target_message_id;

  return pg_catalog.jsonb_set(message_result, '{attachments}', result_attachments, true);
end;
$$;

revoke all on function public.create_voice_message_with_duration(uuid, uuid, text, jsonb, uuid, integer, boolean, boolean)
  from public, anon;
grant execute on function public.create_voice_message_with_duration(uuid, uuid, text, jsonb, uuid, integer, boolean, boolean)
  to authenticated;

-- Scheduled messages table & RPC dispatcher
create table if not exists public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  client_message_id uuid not null default gen_random_uuid(),
  body text not null check (char_length(btrim(body)) between 1 and 10000),
  reply_to_message_id uuid references public.messages(id) on delete set null,
  is_spoiler boolean not null default false,
  is_silent boolean not null default false,
  scheduled_for timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'cancelled', 'failed')),
  dispatched_message_id uuid references public.messages(id) on delete set null,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_scheduled_messages_due
  on public.scheduled_messages (status, scheduled_for asc);

create index if not exists idx_scheduled_messages_conv_sender
  on public.scheduled_messages (conversation_id, sender_id, status, scheduled_for asc);

drop trigger if exists scheduled_messages_set_updated_at on public.scheduled_messages;
create trigger scheduled_messages_set_updated_at
before update on public.scheduled_messages
for each row execute function private.set_updated_at();

alter table public.scheduled_messages enable row level security;

drop policy if exists scheduled_messages_select_owner on public.scheduled_messages;
create policy scheduled_messages_select_owner
  on public.scheduled_messages
  for select
  to authenticated
  using (
    sender_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
  );

drop policy if exists scheduled_messages_insert_owner on public.scheduled_messages;
create policy scheduled_messages_insert_owner
  on public.scheduled_messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
    and scheduled_for > now()
    and status = 'pending'
  );

drop policy if exists scheduled_messages_update_owner on public.scheduled_messages;
create policy scheduled_messages_update_owner
  on public.scheduled_messages
  for update
  to authenticated
  using (
    sender_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
  )
  with check (
    sender_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
    and status in ('pending', 'cancelled')
  );

drop policy if exists scheduled_messages_delete_owner on public.scheduled_messages;
create policy scheduled_messages_delete_owner
  on public.scheduled_messages
  for delete
  to authenticated
  using (
    sender_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
  );

grant select, insert, update, delete on public.scheduled_messages to authenticated;

create or replace function public.dispatch_due_scheduled_messages(
  p_conversation_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  rec public.scheduled_messages%rowtype;
  dispatched_id uuid;
  dispatched_count integer := 0;
begin
  if current_user_id is not null and p_conversation_id is not null then
    if not private.is_conversation_member(p_conversation_id) then
      raise exception 'Forbidden' using errcode = '42501';
    end if;
  end if;

  for rec in
    select sm.*
    from public.scheduled_messages as sm
    where sm.status = 'pending'
      and sm.scheduled_for <= now()
      and (
        (current_user_id is null and (p_conversation_id is null or sm.conversation_id = p_conversation_id))
        or (current_user_id is not null and p_conversation_id is not null and sm.conversation_id = p_conversation_id)
        or (current_user_id is not null and p_conversation_id is null and sm.sender_id = current_user_id)
      )
    order by sm.scheduled_for asc
    limit 50
    for update skip locked
  loop
    begin
      if exists (
        select 1 from public.conversations c
        where c.id = rec.conversation_id and c.dissolved_at is not null
      ) then
        update public.scheduled_messages
        set status = 'failed',
            error_message = 'Cuộc trò chuyện đã bị giải tán.'
        where id = rec.id;
        continue;
      end if;

      insert into public.messages (
        conversation_id,
        sender_id,
        client_message_id,
        body,
        reply_to_message_id,
        is_spoiler,
        is_silent
      )
      values (
        rec.conversation_id,
        rec.sender_id,
        rec.client_message_id,
        rec.body,
        rec.reply_to_message_id,
        rec.is_spoiler,
        rec.is_silent
      )
      on conflict (conversation_id, sender_id, client_message_id)
        where client_message_id is not null
        do update set body = excluded.body
      returning id into dispatched_id;

      update public.scheduled_messages
      set status = 'sent',
          dispatched_message_id = dispatched_id,
          error_message = null
      where id = rec.id;

      dispatched_count := dispatched_count + 1;
    exception when others then
      update public.scheduled_messages
      set status = 'failed',
          error_message = left(sqlerrm, 300)
      where id = rec.id;
    end;
  end loop;

  return dispatched_count;
end;
$$;

revoke all on function public.dispatch_due_scheduled_messages(uuid) from public, anon;
grant execute on function public.dispatch_due_scheduled_messages(uuid) to authenticated, service_role;

-- Optional pg_cron minute scheduler (ignored cleanly if pg_cron extension is unavailable)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('haloo-dispatch-scheduled-messages');
    perform cron.schedule(
      'haloo-dispatch-scheduled-messages',
      '* * * * *',
      $cron$select public.dispatch_due_scheduled_messages(null);$cron$
    );
  end if;
exception when others then
  null;
end $$;

-- Shared per-conversation keyword particle effects
create table if not exists public.conversation_keyword_effects (
  conversation_id uuid primary key references public.conversations(id) on delete cascade,
  enabled boolean not null default true,
  rules jsonb not null default '[]'::jsonb check (pg_catalog.jsonb_typeof(rules) = 'array'),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

drop trigger if exists conversation_keyword_effects_set_updated_at on public.conversation_keyword_effects;
create trigger conversation_keyword_effects_set_updated_at
before update on public.conversation_keyword_effects
for each row execute function private.set_updated_at();

alter table public.conversation_keyword_effects enable row level security;

drop policy if exists conversation_keyword_effects_select_member on public.conversation_keyword_effects;
create policy conversation_keyword_effects_select_member
  on public.conversation_keyword_effects
  for select
  to authenticated
  using (private.is_conversation_member(conversation_id));

drop policy if exists conversation_keyword_effects_insert_member on public.conversation_keyword_effects;
create policy conversation_keyword_effects_insert_member
  on public.conversation_keyword_effects
  for insert
  to authenticated
  with check (private.is_conversation_member(conversation_id));

drop policy if exists conversation_keyword_effects_update_member on public.conversation_keyword_effects;
create policy conversation_keyword_effects_update_member
  on public.conversation_keyword_effects
  for update
  to authenticated
  using (private.is_conversation_member(conversation_id))
  with check (private.is_conversation_member(conversation_id));

grant select, insert, update on public.conversation_keyword_effects to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.scheduled_messages;
exception when duplicate_object then null;
when others then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.conversation_keyword_effects;
exception when duplicate_object then null;
when others then null;
end $$;

notify pgrst, 'reload schema';
