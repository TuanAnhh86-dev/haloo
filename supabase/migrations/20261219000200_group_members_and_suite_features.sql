-- Group member invitations, Saved Messages ('saved' conversation),
-- Pin conversations, Edit sent messages (15-min window), Disappearing messages,
-- Typing/Recording broadcast policies, Group Polls, @Mentions (with mute-bypass push),
-- and Personal Message Bookmarks.

-- ============================================================================
-- 1. Conversations: support 'saved' self-notes & disappearing message timer
-- ============================================================================
alter table public.conversations
  drop constraint if exists conversations_kind;

alter table public.conversations
  add constraint conversations_kind
  check (kind in ('direct', 'group', 'saved'));

alter table public.conversations
  drop constraint if exists conversations_direct_pair;

alter table public.conversations
  add constraint conversations_direct_pair check (
    (kind = 'direct' and (
      direct_user_low is null
      or direct_user_high is null
      or direct_user_low < direct_user_high
    ))
    or (kind in ('group', 'saved') and direct_user_low is null and direct_user_high is null)
  );

create unique index if not exists conversations_saved_owner_unique_idx
  on public.conversations (created_by)
  where kind = 'saved'
    and created_by is not null;

alter table public.conversations
  add column if not exists disappearing_seconds integer;

alter table public.conversations
  drop constraint if exists conversations_disappearing_seconds_valid;

alter table public.conversations
  add constraint conversations_disappearing_seconds_valid
  check (disappearing_seconds is null or disappearing_seconds in (86400, 604800));

create or replace function public.get_or_create_saved_conversation()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  result_conversation_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select conversation.id
    into result_conversation_id
  from public.conversations as conversation
  where conversation.kind = 'saved'
    and conversation.created_by = current_user_id
  limit 1;

  if result_conversation_id is null then
    insert into public.conversations (
      kind,
      created_by,
      title,
      inbox_status,
      last_message_at
    )
    values (
      'saved',
      current_user_id,
      'Tin nhắn đã lưu',
      'normal',
      pg_catalog.now()
    )
    on conflict (created_by)
      where kind = 'saved'
        and created_by is not null
      do nothing
    returning id into result_conversation_id;

    if result_conversation_id is null then
      select conversation.id
        into result_conversation_id
      from public.conversations as conversation
      where conversation.kind = 'saved'
        and conversation.created_by = current_user_id
      limit 1;
    end if;
  end if;

  insert into public.conversation_members (conversation_id, user_id, role)
  values (result_conversation_id, current_user_id, 'admin')
  on conflict (conversation_id, user_id) do nothing;

  return result_conversation_id;
end;
$$;

revoke all on function public.get_or_create_saved_conversation() from public, anon;
grant execute on function public.get_or_create_saved_conversation() to authenticated;

-- ============================================================================
-- 2. Group Add Members RPC (admin/creator enforced, syncs members + system notice)
-- ============================================================================
create or replace function public.add_group_members(
  p_conversation_id uuid,
  p_user_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_conv public.conversations;
  is_actor_admin boolean := false;
  actor_name text;
  candidate_id uuid;
  candidate_name text;
  added_ids uuid[] := '{}'::uuid[];
  added_names text[] := '{}'::text[];
  had_blocked_candidate boolean := false;
  notice_message public.messages;
  summary_names text;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_id is null or p_user_ids is null or pg_catalog.cardinality(p_user_ids) = 0 then
    raise exception 'Please select at least one member' using errcode = '22023';
  end if;

  select * into target_conv
  from public.conversations
  where id = p_conversation_id
  for update;

  if not found or target_conv.kind <> 'group' then
    raise exception 'Group conversation not found' using errcode = '22023';
  end if;

  if target_conv.dissolved_at is not null then
    raise exception 'This group has been disbanded' using errcode = '42501';
  end if;

  select (
    target_conv.created_by = current_user_id
    or exists (
      select 1
      from public.conversation_members as cm
      where cm.conversation_id = p_conversation_id
        and cm.user_id = current_user_id
        and cm.role = 'admin'
    )
  ) into is_actor_admin;

  if not is_actor_admin then
    raise exception 'Only group admins can add members' using errcode = '42501';
  end if;

  select coalesce(nullif(pg_catalog.btrim(display_name), ''), 'Quản trị viên')
    into actor_name
  from public.profiles
  where id = current_user_id;

  for candidate_id in
    select distinct id_val
    from pg_catalog.unnest(p_user_ids) as id_val
    where id_val is not null and id_val <> current_user_id
  loop
    select nullif(pg_catalog.btrim(p.display_name), '')
      into candidate_name
    from public.profiles as p
    where p.id = candidate_id;

    if candidate_name is null then
      continue;
    end if;

    if exists (
      select 1
      from public.conversation_members as existing
      where existing.conversation_id = p_conversation_id
        and existing.user_id = candidate_id
    ) then
      continue;
    end if;

    if private.is_user_blocked_between(current_user_id, candidate_id) then
      had_blocked_candidate := true;
      continue;
    end if;

    insert into public.conversation_members (conversation_id, user_id, role)
    values (p_conversation_id, candidate_id, 'member')
    on conflict (conversation_id, user_id) do nothing;

    if found then
      added_ids := array_append(added_ids, candidate_id);
      added_names := array_append(added_names, candidate_name);
    end if;
  end loop;

  if pg_catalog.coalesce(pg_catalog.cardinality(added_ids), 0) = 0 then
    if had_blocked_candidate then
      raise exception 'Cannot add a blocked user to the group' using errcode = '42501';
    end if;
    return pg_catalog.jsonb_build_object(
      'added_user_ids', '[]'::jsonb,
      'message', null
    );
  end if;

  if pg_catalog.cardinality(added_names) <= 3 then
    summary_names := pg_catalog.array_to_string(added_names, ', ');
  else
    summary_names := pg_catalog.concat(
      added_names[1],
      ', ',
      added_names[2],
      ' và ',
      (pg_catalog.cardinality(added_names) - 2)::text,
      ' người khác'
    );
  end if;

  insert into public.messages (
    conversation_id,
    sender_id,
    client_message_id,
    body
  )
  values (
    p_conversation_id,
    null,
    gen_random_uuid(),
    pg_catalog.concat(actor_name, ' đã thêm ', summary_names, ' vào nhóm')
  )
  returning * into notice_message;

  return pg_catalog.jsonb_build_object(
    'added_user_ids', pg_catalog.to_jsonb(added_ids),
    'message', pg_catalog.to_jsonb(notice_message)
  );
end;
$$;

revoke all on function public.add_group_members(uuid, uuid[]) from public, anon;
grant execute on function public.add_group_members(uuid, uuid[]) to authenticated;

-- ============================================================================
-- 3. Conversation Pin (`conversation_preferences.pinned_at`)
-- ============================================================================
alter table public.conversation_preferences
  add column if not exists pinned_at timestamptz;

create index if not exists idx_conversation_preferences_pinned
  on public.conversation_preferences (user_id, pinned_at desc)
  where pinned_at is not null;

-- ============================================================================
-- 4. Messages: Edit (15m window), Disappearing Expiry & @Mentions
-- ============================================================================
alter table public.messages
  add column if not exists edited_at timestamptz,
  add column if not exists expires_at timestamptz,
  add column if not exists mentions uuid[];

create index if not exists idx_messages_expires_at
  on public.messages (conversation_id, expires_at)
  where expires_at is not null;

create index if not exists idx_messages_mentions_gin
  on public.messages using gin (mentions)
  where mentions is not null;

create or replace function private.apply_disappearing_message_expiry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  conv_seconds integer;
begin
  if new.sender_id is null or new.expires_at is not null then
    return new;
  end if;

  select c.disappearing_seconds
    into conv_seconds
  from public.conversations as c
  where c.id = new.conversation_id;

  if conv_seconds is not null and conv_seconds > 0 then
    new.expires_at := pg_catalog.now() + pg_catalog.make_interval(secs => conv_seconds);
  end if;

  return new;
end;
$$;

revoke all on function private.apply_disappearing_message_expiry() from public, anon, authenticated;

drop trigger if exists messages_apply_disappearing_expiry on public.messages;
create trigger messages_apply_disappearing_expiry
before insert on public.messages
for each row execute function private.apply_disappearing_message_expiry();

-- Update messages SELECT policy so expired messages are hidden at DB level too
drop policy if exists messages_read_membership on public.messages;
create policy messages_read_membership
  on public.messages
  for select
  to authenticated
  using (
    (select private.is_conversation_member(conversation_id))
    and (expires_at is null or expires_at > pg_catalog.now())
  );

-- Update unread count RPC so expired disappearing messages do not count as unread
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
   and (m.expires_at is null or m.expires_at > pg_catalog.now())
  where cm.user_id = current_user_id
    and cm.conversation_id = any(p_conversation_ids)
  group by cm.conversation_id;
end;
$$;

revoke all on function public.get_unread_message_counts(uuid[]) from public, anon;
grant execute on function public.get_unread_message_counts(uuid[]) to authenticated;

create or replace function public.set_conversation_disappearing_timer(
  p_conversation_id uuid,
  p_seconds integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_conv public.conversations;
  is_actor_admin boolean := false;
  actor_name text;
  notice_text text;
  notice_message public.messages;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_seconds is not null and p_seconds not in (86400, 604800) then
    raise exception 'Invalid disappearing timer option' using errcode = '22023';
  end if;

  select * into target_conv
  from public.conversations
  where id = p_conversation_id
  for update;

  if not found or target_conv.dissolved_at is not null then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;

  if not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  if target_conv.kind = 'group' then
    select (
      target_conv.created_by = current_user_id
      or exists (
        select 1
        from public.conversation_members as cm
        where cm.conversation_id = p_conversation_id
          and cm.user_id = current_user_id
          and cm.role = 'admin'
      )
    ) into is_actor_admin;
    if not is_actor_admin then
      raise exception 'Only group admins can change disappearing message settings' using errcode = '42501';
    end if;
  elsif target_conv.kind = 'direct' and private.is_direct_conversation_blocked(p_conversation_id, current_user_id) then
    raise exception 'Conversation is blocked' using errcode = '42501';
  end if;

  update public.conversations
  set disappearing_seconds = p_seconds
  where id = p_conversation_id;

  select coalesce(nullif(pg_catalog.btrim(display_name), ''), 'Thành viên')
    into actor_name
  from public.profiles
  where id = current_user_id;

  if p_seconds = 86400 then
    notice_text := pg_catalog.concat(actor_name, ' đã bật tin nhắn tự hủy sau 24 giờ');
  elsif p_seconds = 604800 then
    notice_text := pg_catalog.concat(actor_name, ' đã bật tin nhắn tự hủy sau 7 ngày');
  else
    notice_text := pg_catalog.concat(actor_name, ' đã tắt tin nhắn tự hủy');
  end if;

  if target_conv.kind <> 'saved' then
    insert into public.messages (
      conversation_id,
      sender_id,
      client_message_id,
      body
    )
    values (
      p_conversation_id,
      null,
      gen_random_uuid(),
      notice_text
    )
    returning * into notice_message;
  end if;

  return pg_catalog.jsonb_build_object(
    'disappearing_seconds', p_seconds,
    'message', case when notice_message.id is not null then pg_catalog.to_jsonb(notice_message) else null end
  );
end;
$$;

revoke all on function public.set_conversation_disappearing_timer(uuid, integer) from public, anon;
grant execute on function public.set_conversation_disappearing_timer(uuid, integer) to authenticated;

-- ============================================================================
-- 5. Polls (`public.polls` & `public.poll_votes`) & Edit Message RPC
-- ============================================================================
create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id uuid not null unique references public.messages(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  question text not null check (pg_catalog.char_length(pg_catalog.btrim(question)) between 1 and 200),
  options jsonb not null,
  allow_multiple boolean not null default false,
  is_anonymous boolean not null default false,
  closed_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index if not exists idx_polls_conversation_created
  on public.polls (conversation_id, created_at desc);

create table if not exists public.poll_votes (
  poll_id uuid not null references public.polls(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  option_id text not null,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (poll_id, option_id, user_id)
);

create index if not exists idx_poll_votes_poll_option
  on public.poll_votes (poll_id, option_id);

alter table public.polls enable row level security;
alter table public.poll_votes enable row level security;

revoke all on table public.polls, public.poll_votes from anon, authenticated;
grant select on table public.polls, public.poll_votes to authenticated;

drop policy if exists polls_select_member on public.polls;
create policy polls_select_member
  on public.polls
  for select
  to authenticated
  using ((select private.is_conversation_member(conversation_id)));

drop policy if exists poll_votes_select_safe on public.poll_votes;
create policy poll_votes_select_safe
  on public.poll_votes
  for select
  to authenticated
  using (
    (select private.is_conversation_member(conversation_id))
    and (
      user_id = (select auth.uid())
      or exists (
        select 1 from public.polls as p
        where p.id = poll_votes.poll_id
          and p.is_anonymous = false
      )
    )
  );

create or replace function public.edit_own_message(
  p_message_id uuid,
  p_body text,
  p_mentions uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_message public.messages;
  target_conv public.conversations;
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  resolved_mentions uuid[];
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if pg_catalog.char_length(clean_body) < 1 or pg_catalog.char_length(p_body) > 10000 then
    raise exception 'Message text must be between 1 and 10000 characters' using errcode = '22023';
  end if;

  select * into target_message
  from public.messages
  where id = p_message_id
  for update;

  if not found then
    raise exception 'Message not found' using errcode = '22023';
  end if;

  if target_message.sender_id <> current_user_id
    or not private.is_conversation_member(target_message.conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  select * into target_conv
  from public.conversations
  where id = target_message.conversation_id;

  if not found or target_conv.dissolved_at is not null then
    raise exception 'Conversation is no longer active' using errcode = '42501';
  end if;

  if target_message.recalled_at is not null
    or coalesce(target_message.is_view_once, false)
    or coalesce(target_message.body, '') like '📞 Cuộc gọi %'
    or exists (select 1 from public.polls as p where p.message_id = target_message.id) then
    raise exception 'This message cannot be edited' using errcode = '42501';
  end if;

  if target_message.expires_at is not null and target_message.expires_at <= pg_catalog.now() then
    raise exception 'Message has expired' using errcode = '42501';
  end if;

  if pg_catalog.now() - target_message.created_at > interval '15 minutes' then
    raise exception 'Messages can only be edited within 15 minutes of sending' using errcode = '42501';
  end if;

  if p_mentions is not null then
    select coalesce(pg_catalog.array_agg(distinct cm.user_id), '{}'::uuid[])
      into resolved_mentions
    from public.conversation_members as cm
    where cm.conversation_id = target_message.conversation_id
      and cm.user_id = any(p_mentions)
      and cm.user_id <> current_user_id;
  end if;

  update public.messages
  set body = p_body,
      edited_at = pg_catalog.now(),
      mentions = case
        when p_mentions is null then mentions
        when pg_catalog.cardinality(resolved_mentions) = 0 then null
        else resolved_mentions
      end
  where id = p_message_id
  returning * into target_message;

  return pg_catalog.to_jsonb(target_message);
end;
$$;

revoke all on function public.edit_own_message(uuid, text, uuid[]) from public, anon;
grant execute on function public.edit_own_message(uuid, text, uuid[]) to authenticated;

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

create or replace function public.get_conversation_polls(
  p_conversation_id uuid,
  p_message_ids uuid[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  summaries jsonb;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(
      private.build_poll_summary_json(p, current_user_id)
      order by p.created_at asc
    ),
    '[]'::jsonb
  )
    into summaries
  from public.polls as p
  where p.conversation_id = p_conversation_id
    and (p_message_ids is null or p.message_id = any(p_message_ids));

  return summaries;
end;
$$;

revoke all on function public.get_conversation_polls(uuid, uuid[]) from public, anon;
grant execute on function public.get_conversation_polls(uuid, uuid[]) to authenticated;

create or replace function public.create_poll_message(
  p_conversation_id uuid,
  p_client_message_id uuid,
  p_question text,
  p_options text[],
  p_allow_multiple boolean default false,
  p_is_anonymous boolean default false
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

  insert into public.polls (
    conversation_id,
    message_id,
    created_by,
    question,
    options,
    allow_multiple,
    is_anonymous
  )
  values (
    p_conversation_id,
    message_row.id,
    current_user_id,
    clean_question,
    normalized_options,
    coalesce(p_allow_multiple, false),
    coalesce(p_is_anonymous, false)
  )
  returning * into poll_row;

  return pg_catalog.jsonb_build_object(
    'message', pg_catalog.to_jsonb(message_row),
    'poll', private.build_poll_summary_json(poll_row, current_user_id)
  );
end;
$$;

revoke all on function public.create_poll_message(uuid, uuid, text, text[], boolean, boolean) from public, anon;
grant execute on function public.create_poll_message(uuid, uuid, text, text[], boolean, boolean) to authenticated;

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

create or replace function public.close_poll(
  p_poll_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_poll public.polls;
  can_close boolean := false;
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

  select (
    target_poll.created_by = current_user_id
    or exists (
      select 1
      from public.conversations as c
      where c.id = target_poll.conversation_id
        and c.created_by = current_user_id
    )
    or exists (
      select 1
      from public.conversation_members as cm
      where cm.conversation_id = target_poll.conversation_id
        and cm.user_id = current_user_id
        and cm.role = 'admin'
    )
  ) into can_close;

  if not can_close then
    raise exception 'Only the poll creator or group admin can close this poll' using errcode = '42501';
  end if;

  update public.polls
  set closed_at = coalesce(closed_at, pg_catalog.now()),
      updated_at = pg_catalog.now()
  where id = p_poll_id
  returning * into target_poll;

  return private.build_poll_summary_json(target_poll, current_user_id);
end;
$$;

revoke all on function public.close_poll(uuid) from public, anon;
grant execute on function public.close_poll(uuid) to authenticated;

-- ============================================================================
-- 6. Personal Message Bookmarks (`public.message_bookmarks`)
-- ============================================================================
create table if not exists public.message_bookmarks (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  message_id uuid not null references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, message_id)
);

create index if not exists idx_message_bookmarks_user_conv
  on public.message_bookmarks (user_id, conversation_id, created_at desc);

alter table public.message_bookmarks enable row level security;
revoke all on table public.message_bookmarks from anon, authenticated;
grant select, insert, delete on table public.message_bookmarks to authenticated;

drop policy if exists message_bookmarks_select_own on public.message_bookmarks;
create policy message_bookmarks_select_own
  on public.message_bookmarks
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
  );

drop policy if exists message_bookmarks_insert_own on public.message_bookmarks;
create policy message_bookmarks_insert_own
  on public.message_bookmarks
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
    and exists (
      select 1 from public.messages as m
      where m.id = message_bookmarks.message_id
        and m.conversation_id = message_bookmarks.conversation_id
        and m.recalled_at is null
    )
  );

drop policy if exists message_bookmarks_delete_own on public.message_bookmarks;
create policy message_bookmarks_delete_own
  on public.message_bookmarks
  for delete
  to authenticated
  using (
    user_id = (select auth.uid())
  );

-- ============================================================================
-- 7. Mentions in attachment/voice/push RPCs
-- ============================================================================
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

revoke all on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid, boolean, boolean, boolean, uuid[])
  from public, anon;
grant execute on function public.create_message_with_attachments(uuid, uuid, text, jsonb, uuid, boolean, boolean, boolean, uuid[])
  to authenticated;

-- Update get_push_targets_for_conversation so @mentions in groups notify even if muted
drop function if exists public.get_push_targets_for_conversation(uuid, boolean, uuid);

create or replace function public.get_push_targets_for_conversation(
  p_conversation_id uuid,
  p_is_call boolean default false,
  p_target_user_id uuid default null,
  p_mentioned_user_ids uuid[] default null
)
returns table (
  recipient_user_id uuid,
  endpoint text,
  p256dh text,
  auth text,
  show_message_preview boolean,
  is_message_request boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  sender_id uuid := (select auth.uid());
begin
  if sender_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_id is null or not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  return query
  select
    ps.user_id as recipient_user_id,
    ps.endpoint,
    ps.p256dh,
    ps.auth,
    coalesce(ups.show_message_preview, true) as show_message_preview,
    (
      c.kind = 'direct'
      and c.inbox_status = 'request'
      and cm.user_id is distinct from c.request_initiator_id
    ) as is_message_request
  from public.conversation_members as cm
  join public.conversations as c
    on c.id = cm.conversation_id
  join public.push_subscriptions as ps
    on ps.user_id = cm.user_id
  left join public.user_privacy_settings as ups
    on ups.user_id = cm.user_id
  left join public.conversation_preferences as cp
    on cp.conversation_id = cm.conversation_id
   and cp.user_id = cm.user_id
  where cm.conversation_id = p_conversation_id
    and cm.user_id <> sender_id
    and (p_target_user_id is null or cm.user_id = p_target_user_id)
    and not private.is_user_blocked_between(sender_id, cm.user_id)
    and (
      not p_is_call
      or (
        c.dissolved_at is null
        and (
          c.kind <> 'direct'
          or (
            c.inbox_status = 'normal'
            and private.are_friends(c.direct_user_low, c.direct_user_high)
          )
        )
        and private.user_allows_calls(cm.user_id)
      )
    )
    and (
      p_is_call
      or (
        cm.archived_at is null
        and (
          (
            (cm.muted_until is null or cm.muted_until <= pg_catalog.now())
            and coalesce(cp.muted, false) = false
          )
          or (
            c.kind = 'group'
            and p_mentioned_user_ids is not null
            and cm.user_id = any(p_mentioned_user_ids)
          )
        )
        and (
          c.kind <> 'direct'
          or c.inbox_status <> 'request'
          or cm.user_id = c.request_initiator_id
          or coalesce(ups.message_request_notifications_enabled, true)
        )
      )
    )
    and coalesce(ups.browser_notifications_enabled, true);
end;
$$;

revoke all on function public.get_push_targets_for_conversation(uuid, boolean, uuid, uuid[]) from public, anon;
grant execute on function public.get_push_targets_for_conversation(uuid, boolean, uuid, uuid[]) to authenticated;

-- ============================================================================
-- 8. Ephemeral Typing / Recording Realtime Broadcast RLS Policies
-- ============================================================================
drop policy if exists chat_typing_members_receive on realtime.messages;
create policy chat_typing_members_receive
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and realtime.topic() ~* '^chat-typing:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and private.is_conversation_member(
      pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
    )
  );

drop policy if exists chat_typing_members_send on realtime.messages;
create policy chat_typing_members_send
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and realtime.topic() ~* '^chat-typing:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and private.is_conversation_member(
      pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
    )
    and not private.is_direct_conversation_blocked(
      pg_catalog.split_part(realtime.topic(), ':', 2)::uuid,
      (select auth.uid())
    )
  );

-- ============================================================================
-- 9. Realtime Publications
-- ============================================================================
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'polls'
  ) then
    alter publication supabase_realtime add table public.polls;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'message_bookmarks'
  ) then
    alter publication supabase_realtime add table public.message_bookmarks;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversation_preferences'
  ) then
    alter publication supabase_realtime add table public.conversation_preferences;
  end if;
end;
$$;

notify pgrst, 'reload schema';
