alter table public.message_attachments
  add column duration_seconds integer;

alter table public.message_attachments
  add constraint message_attachments_audio_duration_valid
  check (
    duration_seconds is null
    or (mime_type like 'audio/%' and duration_seconds >= 0)
  );

create or replace function public.create_voice_message_with_duration(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_body text,
  p_attachments jsonb,
  p_reply_to_message_id uuid,
  p_audio_duration_seconds integer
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
    p_reply_to_message_id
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

revoke all on function public.create_voice_message_with_duration(uuid, uuid, text, jsonb, uuid, integer)
  from public, anon;
grant execute on function public.create_voice_message_with_duration(uuid, uuid, text, jsonb, uuid, integer)
  to authenticated;

notify pgrst, 'reload schema';
