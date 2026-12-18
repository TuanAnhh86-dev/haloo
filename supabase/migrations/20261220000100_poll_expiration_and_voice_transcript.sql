-- ============================================================================
-- Migration: Poll Expiration (`expires_at`) & Persistent Voice Transcripts
-- 1. Add `expires_at timestamptz` to `public.polls`
-- 2. Update `private.build_poll_summary_json`, `public.create_poll_message`,
--    and `public.toggle_poll_vote` to persist and enforce poll expiration
-- 3. Add `public.save_attachment_transcript(uuid, text)` so voice-to-text
--    results from live dictation, server STT, or browser Whisper persist in DB
-- 4. Reload PostgREST schema cache
-- ============================================================================

-- 1. Add optional poll expiration timestamp
alter table public.polls
  add column if not exists expires_at timestamptz;

create index if not exists idx_polls_expires_at
  on public.polls (expires_at)
  where expires_at is not null;

-- 2. Include expires_at inside build_poll_summary_json
create or replace function private.build_poll_summary_json(
  p_poll public.polls,
  p_viewer_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  counts_map jsonb;
  my_options jsonb;
  total_voters integer;
  voters_map jsonb := null;
begin
  select coalesce(
    pg_catalog.jsonb_object_agg(counts.option_id, counts.vote_count),
    '{}'::jsonb
  )
    into counts_map
  from (
    select v.option_id, pg_catalog.count(*)::integer as vote_count
    from public.poll_votes as v
    where v.poll_id = p_poll.id
    group by v.option_id
  ) as counts;

  select coalesce(
    pg_catalog.jsonb_agg(v.option_id order by v.created_at asc),
    '[]'::jsonb
  )
    into my_options
  from public.poll_votes as v
  where v.poll_id = p_poll.id
    and v.user_id = p_viewer_id;

  select pg_catalog.count(distinct v.user_id)::integer
    into total_voters
  from public.poll_votes as v
  where v.poll_id = p_poll.id;

  if not p_poll.is_anonymous then
    select coalesce(
      pg_catalog.jsonb_object_agg(opt_group.option_id, opt_group.voter_list),
      '{}'::jsonb
    )
      into voters_map
    from (
      select
        v.option_id,
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'id', prof.id,
            'display_name', prof.display_name,
            'avatar_url', prof.avatar_url
          )
          order by v.created_at asc
        ) as voter_list
      from public.poll_votes as v
      join public.profiles as prof
        on prof.id = v.user_id
      where v.poll_id = p_poll.id
      group by v.option_id
    ) as opt_group;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', p_poll.id,
    'conversation_id', p_poll.conversation_id,
    'message_id', p_poll.message_id,
    'created_by', p_poll.created_by,
    'question', p_poll.question,
    'options', p_poll.options,
    'allow_multiple', p_poll.allow_multiple,
    'is_anonymous', p_poll.is_anonymous,
    'closed_at', p_poll.closed_at,
    'expires_at', p_poll.expires_at,
    'created_at', p_poll.created_at,
    'updated_at', p_poll.updated_at,
    'total_voters', coalesce(total_voters, 0),
    'counts', counts_map,
    'my_option_ids', my_options,
    'voters', voters_map
  );
end;
$$;

revoke all on function private.build_poll_summary_json(public.polls, uuid) from public, anon, authenticated;

-- 3. Update create_poll_message to accept optional p_expires_at
drop function if exists public.create_poll_message(uuid, uuid, text, text[], boolean, boolean);
drop function if exists public.create_poll_message(uuid, uuid, text, text[], boolean, boolean, timestamptz);

create or replace function public.create_poll_message(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_question text,
  p_options text[],
  p_allow_multiple boolean default false,
  p_is_anonymous boolean default false,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_conv public.conversations;
  clean_question text := pg_catalog.btrim(coalesce(p_question, ''));
  normalized_options jsonb;
  option_count integer;
  message_row public.messages;
  poll_row public.polls;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_id is null or p_client_message_id is null then
    raise exception 'Invalid poll payload' using errcode = '22023';
  end if;

  if pg_catalog.char_length(clean_question) not between 1 and 200 then
    raise exception 'Poll question must be between 1 and 200 characters' using errcode = '22023';
  end if;

  select * into target_conv
  from public.conversations
  where id = p_conversation_id;

  if not found or target_conv.kind <> 'group' or target_conv.dissolved_at is not null then
    raise exception 'Polls can only be created in active group conversations' using errcode = '42501';
  end if;

  if not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  with cleaned as (
    select
      pg_catalog.row_number() over (order by ord) as idx,
      pg_catalog.left(pg_catalog.btrim(opt_text), 120) as text
    from pg_catalog.unnest(coalesce(p_options, '{}'::text[])) with ordinality as t(opt_text, ord)
    where pg_catalog.char_length(pg_catalog.btrim(coalesce(opt_text, ''))) > 0
  )
  select
    pg_catalog.count(*)::integer,
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', pg_catalog.concat('opt_', idx::text),
        'text', text
      )
      order by idx
    )
    into option_count, normalized_options
  from cleaned;

  if coalesce(option_count, 0) not between 2 and 10 then
    raise exception 'Polls require between 2 and 10 non-empty options' using errcode = '22023';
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
    pg_catalog.concat('📊 ', clean_question)
  )
  on conflict (conversation_id, sender_id, client_message_id)
    where client_message_id is not null
    do nothing
  returning * into message_row;

  if message_row.id is null then
    select * into message_row
    from public.messages
    where conversation_id = p_conversation_id
      and sender_id = current_user_id
      and client_message_id = p_client_message_id;

    select * into poll_row
    from public.polls
    where message_id = message_row.id;

    return pg_catalog.jsonb_build_object(
      'message', pg_catalog.to_jsonb(message_row),
      'poll', case when poll_row.id is not null then private.build_poll_summary_json(poll_row, current_user_id) else null end
    );
  end if;

  if p_expires_at is not null then
    if p_expires_at <= pg_catalog.now() then
      raise exception 'Poll expiration time must be in the future' using errcode = '22023';
    end if;
    if p_expires_at > pg_catalog.now() + interval '365 days' then
      raise exception 'Poll expiration time cannot exceed 365 days' using errcode = '22023';
    end if;
  end if;

  insert into public.polls (
    conversation_id,
    message_id,
    created_by,
    question,
    options,
    allow_multiple,
    is_anonymous,
    expires_at
  )
  values (
    p_conversation_id,
    message_row.id,
    current_user_id,
    clean_question,
    normalized_options,
    coalesce(p_allow_multiple, false),
    coalesce(p_is_anonymous, false),
    p_expires_at
  )
  returning * into poll_row;

  return pg_catalog.jsonb_build_object(
    'message', pg_catalog.to_jsonb(message_row),
    'poll', private.build_poll_summary_json(poll_row, current_user_id)
  );
end;
$$;

revoke all on function public.create_poll_message(uuid, uuid, text, text[], boolean, boolean, timestamptz) from public, anon;
grant execute on function public.create_poll_message(uuid, uuid, text, text[], boolean, boolean, timestamptz) to authenticated;

-- 4. Enforce expires_at inside toggle_poll_vote
create or replace function public.toggle_poll_vote(
  p_poll_id uuid,
  p_option_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_poll public.polls;
  target_conv public.conversations;
  already_voted boolean := false;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select * into target_poll
  from public.polls
  where id = p_poll_id
  for update;

  if not found then
    raise exception 'Poll not found' using errcode = '22023';
  end if;

  if not private.is_conversation_member(target_poll.conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  select * into target_conv
  from public.conversations
  where id = target_poll.conversation_id;

  if not found or target_conv.dissolved_at is not null then
    raise exception 'Group has been disbanded' using errcode = '42501';
  end if;

  if target_poll.closed_at is not null then
    raise exception 'This poll has been closed' using errcode = '42501';
  end if;

  if target_poll.expires_at is not null and target_poll.expires_at <= pg_catalog.now() then
    raise exception 'This poll has expired' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from pg_catalog.jsonb_array_elements(target_poll.options) as item(value)
    where item.value ->> 'id' = p_option_id
  ) then
    raise exception 'Invalid poll option' using errcode = '22023';
  end if;

  select exists (
    select 1
    from public.poll_votes as v
    where v.poll_id = p_poll_id
      and v.option_id = p_option_id
      and v.user_id = current_user_id
  ) into already_voted;

  if already_voted then
    delete from public.poll_votes
    where poll_id = p_poll_id
      and option_id = p_option_id
      and user_id = current_user_id;
  else
    if not target_poll.allow_multiple then
      delete from public.poll_votes
      where poll_id = p_poll_id
        and user_id = current_user_id;
    end if;

    insert into public.poll_votes (poll_id, conversation_id, option_id, user_id)
    values (p_poll_id, target_poll.conversation_id, p_option_id, current_user_id)
    on conflict (poll_id, option_id, user_id) do nothing;
  end if;

  update public.polls
  set updated_at = pg_catalog.now()
  where id = p_poll_id
  returning * into target_poll;

  return private.build_poll_summary_json(target_poll, current_user_id);
end;
$$;

revoke all on function public.toggle_poll_vote(uuid, text) from public, anon;
grant execute on function public.toggle_poll_vote(uuid, text) to authenticated;

-- 5. Allow conversation members to persist a voice attachment transcript once resolved
alter table public.message_attachments
  add column if not exists transcript text;

drop function if exists public.save_attachment_transcript(uuid, text);

create or replace function public.save_attachment_transcript(
  p_attachment_id uuid,
  p_transcript text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_att public.message_attachments;
  clean_transcript text := pg_catalog.left(pg_catalog.btrim(coalesce(p_transcript, '')), 10000);
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_attachment_id is null or pg_catalog.char_length(clean_transcript) < 1 then
    raise exception 'Transcript must not be empty' using errcode = '22023';
  end if;

  select * into target_att
  from public.message_attachments
  where id = p_attachment_id
  for update;

  if not found or target_att.recalled_at is not null then
    raise exception 'Voice attachment not found' using errcode = '22023';
  end if;

  if target_att.file_kind is distinct from 'audio'
    and coalesce(target_att.mime_type, '') not like 'audio/%' then
    raise exception 'Transcripts are only supported for audio attachments' using errcode = '22023';
  end if;

  if not private.is_conversation_member(target_att.conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  if (select private.is_direct_conversation_blocked(target_att.conversation_id, current_user_id)) then
    raise exception 'Conversation is blocked' using errcode = '42501';
  end if;

  if target_att.transcript is null
    or pg_catalog.btrim(target_att.transcript) = ''
    or target_att.sender_id = current_user_id then
    update public.message_attachments
    set transcript = clean_transcript
    where id = p_attachment_id;
    return clean_transcript;
  end if;

  return target_att.transcript;
end;
$$;

revoke all on function public.save_attachment_transcript(uuid, text) from public, anon;
grant execute on function public.save_attachment_transcript(uuid, text) to authenticated;

notify pgrst, 'reload schema';
