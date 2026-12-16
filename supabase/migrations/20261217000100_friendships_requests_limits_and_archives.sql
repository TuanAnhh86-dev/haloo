-- Migration: Strict Friendships, Stranger 3-Message Hard Limit, Message Requests,
-- Conversation Archives (auto-muted), Privacy/Notification Settings, and Call Guards.

-- ============================================================================
-- 1. User Privacy & Notification Settings Extensions
-- ============================================================================
alter table public.user_privacy_settings
  add column if not exists friend_request_policy text not null default 'everyone',
  add column if not exists friend_request_notifications_enabled boolean not null default true,
  add column if not exists message_request_notifications_enabled boolean not null default true;

alter table public.user_privacy_settings
  drop constraint if exists user_privacy_settings_friend_request_policy_check;

alter table public.user_privacy_settings
  add constraint user_privacy_settings_friend_request_policy_check
    check (friend_request_policy in ('everyone', 'nobody'));

grant update (
  friend_request_policy,
  friend_request_notifications_enabled,
  message_request_notifications_enabled
) on public.user_privacy_settings to authenticated;

-- ============================================================================
-- 2. Friendships Table & Strict Constraints
-- ============================================================================
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null
    references public.profiles (id) on delete cascade,
  user_high uuid not null
    references public.profiles (id) on delete cascade,
  requester_id uuid not null
    references public.profiles (id) on delete cascade,
  addressee_id uuid not null
    references public.profiles (id) on delete cascade,
  status text not null
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  note text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  responded_at timestamptz,
  constraint friendships_no_self check (requester_id <> addressee_id),
  constraint friendships_pair_ordered check (
    user_low < user_high
    and (
      (requester_id = user_low and addressee_id = user_high)
      or (requester_id = user_high and addressee_id = user_low)
    )
  ),
  constraint friendships_unique_pair unique (user_low, user_high),
  constraint friendships_note_length check (
    note is null or pg_catalog.char_length(pg_catalog.btrim(note)) <= 160
  )
);

create index if not exists friendships_requester_status_idx
  on public.friendships (requester_id, status, updated_at desc);

create index if not exists friendships_addressee_status_idx
  on public.friendships (addressee_id, status, updated_at desc);

drop trigger if exists friendships_set_updated_at on public.friendships;
create trigger friendships_set_updated_at
before update on public.friendships
for each row execute function private.set_updated_at();

alter table public.friendships enable row level security;
revoke all on table public.friendships from anon, authenticated;
grant select on table public.friendships to authenticated;

drop policy if exists friendships_read_involved on public.friendships;
create policy friendships_read_involved
  on public.friendships
  for select
  to authenticated
  using (
    requester_id = (select auth.uid())
    or addressee_id = (select auth.uid())
  );

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'friendships'
  ) then
    alter publication supabase_realtime add table public.friendships;
  end if;
end;
$$;

-- ============================================================================
-- 3. In-App Notifications Table (Friend Requests, Accepted, Message Requests)
-- ============================================================================
create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references public.profiles (id) on delete cascade,
  actor_id uuid
    references public.profiles (id) on delete set null,
  kind text not null
    check (kind in ('friend_request', 'friend_accepted', 'message_request')),
  reference_id uuid,
  conversation_id uuid
    references public.conversations (id) on delete cascade,
  body text,
  read_at timestamptz,
  created_at timestamptz not null default pg_catalog.now()
);

create index if not exists user_notifications_user_created_idx
  on public.user_notifications (user_id, created_at desc);

create index if not exists user_notifications_unread_idx
  on public.user_notifications (user_id, read_at)
  where read_at is null;

alter table public.user_notifications enable row level security;
revoke all on table public.user_notifications from anon, authenticated;
grant select on table public.user_notifications to authenticated;
grant update (read_at) on table public.user_notifications to authenticated;

drop policy if exists user_notifications_read_self on public.user_notifications;
create policy user_notifications_read_self
  on public.user_notifications
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists user_notifications_update_self on public.user_notifications;
create policy user_notifications_update_self
  on public.user_notifications
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_notifications'
  ) then
    alter publication supabase_realtime add table public.user_notifications;
  end if;
end;
$$;

-- ============================================================================
-- 4. Conversation Request Status, 3-Message Counter, and Member Archive
-- ============================================================================
alter table public.conversations
  add column if not exists inbox_status text not null default 'normal',
  add column if not exists request_initiator_id uuid
    references public.profiles (id) on delete set null,
  add column if not exists request_message_count integer not null default 0;

alter table public.conversations
  drop constraint if exists conversations_inbox_status_check;

alter table public.conversations
  add constraint conversations_inbox_status_check
    check (inbox_status in ('normal', 'request'));

alter table public.conversations
  drop constraint if exists conversations_request_message_count_check;

alter table public.conversations
  add constraint conversations_request_message_count_check
    check (request_message_count >= 0);

alter table public.conversation_members
  add column if not exists archived_at timestamptz;

grant update (last_read_at, muted_until, cleared_at, archived_at)
  on public.conversation_members
  to authenticated;

-- ============================================================================
-- 5. Security Helpers: Real Friendships + Privacy + Block Linkage
-- ============================================================================
create or replace function private.are_friends(user_a uuid, user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select user_a is not null
    and user_b is not null
    and user_a <> user_b
    and exists (
      select 1
      from public.friendships as f
      where f.user_low = least(user_a, user_b)
        and f.user_high = greatest(user_a, user_b)
        and f.status = 'accepted'
    );
$$;

revoke all on function private.are_friends(uuid, uuid) from public, anon;
grant execute on function private.are_friends(uuid, uuid) to authenticated;

create or replace function private.user_allows_friend_requests(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select settings.friend_request_policy = 'everyone'
    from public.user_privacy_settings as settings
    where settings.user_id = target_user_id
  ), true);
$$;

revoke all on function private.user_allows_friend_requests(uuid) from public, anon, authenticated;

create or replace function private.user_allows_messages(target_user_id uuid, sender_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case coalesce((
    select settings.direct_message_policy
    from public.user_privacy_settings as settings
    where settings.user_id = target_user_id
  ), 'everyone')
    when 'everyone' then true
    when 'friends' then private.are_friends(target_user_id, sender_user_id)
    else false
  end;
$$;

revoke all on function private.user_allows_messages(uuid, uuid) from public, anon, authenticated;

create or replace function private.user_allows_calls(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case coalesce((
    select settings.call_policy
    from public.user_privacy_settings as settings
    where settings.user_id = target_user_id
  ), 'everyone')
    when 'everyone' then true
    when 'friends' then private.are_friends(target_user_id, (select auth.uid()))
    when 'known' then private.are_friends(target_user_id, (select auth.uid()))
      or private.user_has_contacted(target_user_id, (select auth.uid()))
    else false
  end;
$$;

revoke all on function private.user_allows_calls(uuid) from public, anon;
grant execute on function private.user_allows_calls(uuid) to authenticated;

-- When a user blocks another user, automatically remove any pending/accepted friendship.
create or replace function private.clear_friendship_on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.friendships
  where user_low = least(new.blocker_id, new.blocked_id)
    and user_high = greatest(new.blocker_id, new.blocked_id);
  return new;
end;
$$;

revoke all on function private.clear_friendship_on_block() from public, anon, authenticated;

drop trigger if exists blocked_users_clear_friendships on public.blocked_users;
create trigger blocked_users_clear_friendships
after insert on public.blocked_users
for each row execute function private.clear_friendship_on_block();

-- ============================================================================
-- 6. Read Receipt Guard & Visible Read Markers (Block Read Receipts in Request)
-- ============================================================================
create or replace function private.guard_read_receipt_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  allows_read_receipts boolean;
  conv_kind text;
  conv_inbox_status text;
  conv_initiator_id uuid;
begin
  if new.last_read_at is not null
     and new.last_read_at is distinct from old.last_read_at
     and new.cleared_at is not distinct from old.cleared_at
     and new.archived_at is not distinct from old.archived_at then
    select c.kind, c.inbox_status, c.request_initiator_id
      into conv_kind, conv_inbox_status, conv_initiator_id
    from public.conversations as c
    where c.id = old.conversation_id;

    -- Recipient reading a message request must NEVER leak Seen/Read receipts back to initiator.
    if conv_kind = 'direct'
       and conv_inbox_status = 'request'
       and old.user_id is distinct from conv_initiator_id then
      new.last_read_at := old.last_read_at;
      return new;
    end if;

    select coalesce(settings.show_read_receipts, true)
      into allows_read_receipts
    from public.user_privacy_settings as settings
    where settings.user_id = old.user_id;

    if coalesce(allows_read_receipts, true) = false then
      if new.muted_until is not distinct from old.muted_until then
        raise exception 'Read receipts are disabled by user privacy settings'
          using errcode = '42501';
      end if;
      new.last_read_at := old.last_read_at;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_read_receipt_update() from public, anon, authenticated;

create or replace function public.get_visible_read_markers(p_conversation_id uuid)
returns table (
  user_id uuid,
  last_read_at timestamptz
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

  if p_conversation_id is null or not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  return query
  select
    cm.user_id,
    cm.last_read_at
  from public.conversation_members as cm
  join public.conversations as c
    on c.id = cm.conversation_id
  where cm.conversation_id = p_conversation_id
    and cm.user_id <> current_user_id
    and cm.last_read_at is not null
    and private.user_shows_read_receipts(cm.user_id)
    and not (
      c.kind = 'direct'
      and c.inbox_status = 'request'
      and cm.user_id is distinct from c.request_initiator_id
    );
end;
$$;

revoke all on function public.get_visible_read_markers(uuid) from public, anon;
grant execute on function public.get_visible_read_markers(uuid) to authenticated;

-- ============================================================================
-- 7. Direct Conversation Creation, Hard 3-Message Trigger & Auto-Promote
-- ============================================================================
create or replace function public.get_or_create_direct_conversation(target_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  low_user_id uuid;
  high_user_id uuid;
  result_conversation_id uuid;
  is_friend boolean;
  target_inbox_status text;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if target_user_id is null or target_user_id = current_user_id then
    raise exception 'Choose another user' using errcode = '22023';
  end if;

  if not exists (select 1 from public.profiles where id = target_user_id) then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  if private.is_user_blocked_between(current_user_id, target_user_id) then
    raise exception 'Conversation is blocked' using errcode = '42501';
  end if;

  low_user_id := least(current_user_id, target_user_id);
  high_user_id := greatest(current_user_id, target_user_id);
  is_friend := private.are_friends(current_user_id, target_user_id);

  select conversation.id
    into result_conversation_id
  from public.conversations as conversation
  where conversation.kind = 'direct'
    and conversation.direct_user_low = low_user_id
    and conversation.direct_user_high = high_user_id;

  if result_conversation_id is null then
    if not is_friend and not private.user_allows_messages(target_user_id, current_user_id) then
      raise exception 'This user only accepts messages from friends'
        using errcode = '42501';
    end if;

    target_inbox_status := case when is_friend then 'normal' else 'request' end;

    insert into public.conversations (
      kind,
      created_by,
      direct_user_low,
      direct_user_high,
      inbox_status,
      request_initiator_id,
      request_message_count
    )
    values (
      'direct',
      current_user_id,
      low_user_id,
      high_user_id,
      target_inbox_status,
      case when target_inbox_status = 'request' then current_user_id else null end,
      0
    )
    on conflict (direct_user_low, direct_user_high)
      where kind = 'direct'
        and direct_user_low is not null
        and direct_user_high is not null
      do nothing
    returning id into result_conversation_id;

    if result_conversation_id is null then
      select conversation.id
        into result_conversation_id
      from public.conversations as conversation
      where conversation.kind = 'direct'
        and conversation.direct_user_low = low_user_id
        and conversation.direct_user_high = high_user_id;
    end if;
  elsif is_friend then
    update public.conversations
    set inbox_status = 'normal'
    where id = result_conversation_id
      and inbox_status = 'request';
  end if;

  insert into public.conversation_members (conversation_id, user_id)
  values
    (result_conversation_id, low_user_id),
    (result_conversation_id, high_user_id)
  on conflict (conversation_id, user_id) do nothing;

  return result_conversation_id;
end;
$$;

revoke all on function public.get_or_create_direct_conversation(uuid) from public, anon;
grant execute on function public.get_or_create_direct_conversation(uuid) to authenticated;

create or replace function private.enforce_direct_conversation_audience()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender_user_id uuid := coalesce(new.created_by, (select auth.uid()));
  recipient_user_id uuid;
begin
  if new.kind <> 'direct' or sender_user_id is null then
    return new;
  end if;

  if sender_user_id = new.direct_user_low then
    recipient_user_id := new.direct_user_high;
  elsif sender_user_id = new.direct_user_high then
    recipient_user_id := new.direct_user_low;
  else
    raise exception 'The conversation creator must be one of the direct participants'
      using errcode = '42501';
  end if;

  if private.is_user_blocked_between(sender_user_id, recipient_user_id) then
    raise exception 'Conversation is blocked' using errcode = '42501';
  end if;

  if private.are_friends(sender_user_id, recipient_user_id) then
    new.inbox_status := 'normal';
    new.request_initiator_id := null;
    return new;
  end if;

  if not private.user_allows_messages(recipient_user_id, sender_user_id) then
    raise exception 'This user only accepts messages from friends'
      using errcode = '42501';
  end if;

  new.inbox_status := coalesce(new.inbox_status, 'request');
  if new.inbox_status = 'request' and new.request_initiator_id is null then
    new.request_initiator_id := sender_user_id;
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_direct_conversation_audience() from public, anon, authenticated;

drop trigger if exists conversations_enforce_direct_audience on public.conversations;
create trigger conversations_enforce_direct_audience
before insert on public.conversations
for each row execute function private.enforce_direct_conversation_audience();

create or replace function private.enforce_direct_message_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  conversation public.conversations;
  recipient_user_id uuid;
  are_direct_friends boolean;
begin
  if new.sender_id is null then
    return new;
  end if;

  -- Lock the conversation row so concurrent inserts cannot race past the 3-message cap.
  select * into conversation
  from public.conversations as row
  where row.id = new.conversation_id
  for update;

  if not found or conversation.kind <> 'direct' then
    return new;
  end if;

  if conversation.direct_user_low is not null
     and conversation.direct_user_high is not null
     and new.sender_id = conversation.direct_user_low then
    recipient_user_id := conversation.direct_user_high;
  elsif conversation.direct_user_low is not null
     and conversation.direct_user_high is not null
     and new.sender_id = conversation.direct_user_high then
    recipient_user_id := conversation.direct_user_low;
  else
    select member.user_id into recipient_user_id
    from public.conversation_members as member
    where member.conversation_id = conversation.id
      and member.user_id <> new.sender_id
    order by member.joined_at
    limit 1;
  end if;

  if recipient_user_id is null then
    raise exception 'The message sender is not a direct conversation participant'
      using errcode = '42501';
  end if;

  if private.is_user_blocked_between(new.sender_id, recipient_user_id) then
    raise exception 'Conversation is blocked' using errcode = '42501';
  end if;

  -- Allow idempotent retries with the same client_message_id without double-counting.
  if new.client_message_id is not null and exists (
    select 1
    from public.messages as existing
    where existing.conversation_id = new.conversation_id
      and existing.sender_id = new.sender_id
      and existing.client_message_id = new.client_message_id
  ) then
    return new;
  end if;

  are_direct_friends := private.are_friends(new.sender_id, recipient_user_id);

  if are_direct_friends then
    if conversation.inbox_status = 'request' then
      update public.conversations
      set inbox_status = 'normal'
      where id = conversation.id;
    end if;
    return new;
  end if;

  if not private.user_allows_messages(recipient_user_id, new.sender_id) then
    raise exception 'This user only accepts messages from friends'
      using errcode = '42501';
  end if;

  if conversation.inbox_status = 'request' then
    if conversation.request_initiator_id is null
       or new.sender_id = conversation.request_initiator_id then
      if conversation.request_message_count >= 3 then
        raise exception 'STRANGER_MESSAGE_LIMIT_REACHED'
          using errcode = 'P0001';
      end if;

      update public.conversations
      set request_message_count = request_message_count + 1,
          request_initiator_id = coalesce(request_initiator_id, new.sender_id)
      where id = conversation.id;
    else
      -- Recipient replied -> atomically promote conversation to normal inbox!
      update public.conversations
      set inbox_status = 'normal'
      where id = conversation.id;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_direct_message_rules() from public, anon, authenticated;

drop trigger if exists messages_enforce_direct_audience on public.messages;
drop trigger if exists messages_enforce_direct_rules on public.messages;
create trigger messages_enforce_direct_rules
before insert on public.messages
for each row execute function private.enforce_direct_message_rules();

-- In-app notification when recipient receives a message in a message request thread
create or replace function private.notify_message_request_on_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  conversation public.conversations;
  recipient_user_id uuid;
  is_archived boolean;
  is_muted boolean;
  notif_enabled boolean;
begin
  if new.sender_id is null then
    return new;
  end if;

  select * into conversation
  from public.conversations as c
  where c.id = new.conversation_id;

  if not found
     or conversation.kind <> 'direct'
     or conversation.inbox_status <> 'request'
     or new.sender_id <> conversation.request_initiator_id then
    return new;
  end if;

  recipient_user_id := case
    when conversation.direct_user_low = new.sender_id then conversation.direct_user_high
    else conversation.direct_user_low
  end;

  if recipient_user_id is null then
    return new;
  end if;

  select
    (cm.archived_at is not null),
    ((cm.muted_until is not null and cm.muted_until > pg_catalog.now()) or coalesce(cp.muted, false))
    into is_archived, is_muted
  from public.conversation_members as cm
  left join public.conversation_preferences as cp
    on cp.conversation_id = cm.conversation_id
   and cp.user_id = cm.user_id
  where cm.conversation_id = conversation.id
    and cm.user_id = recipient_user_id;

  if coalesce(is_archived, false) or coalesce(is_muted, false) then
    return new;
  end if;

  select coalesce(ups.message_request_notifications_enabled, true)
    into notif_enabled
  from public.user_privacy_settings as ups
  where ups.user_id = recipient_user_id;

  if coalesce(notif_enabled, true) then
    insert into public.user_notifications (
      user_id,
      actor_id,
      kind,
      conversation_id,
      body
    )
    values (
      recipient_user_id,
      new.sender_id,
      'message_request',
      conversation.id,
      left(coalesce(nullif(pg_catalog.btrim(new.body), ''), 'Tin nhắn chờ mới'), 140)
    );
  end if;

  return new;
end;
$$;

revoke all on function private.notify_message_request_on_insert() from public, anon, authenticated;

drop trigger if exists messages_notify_message_request on public.messages;
create trigger messages_notify_message_request
after insert on public.messages
for each row execute function private.notify_message_request_on_insert();

-- ============================================================================
-- 8. Friendship Lifecycle & Archive / Accept RPCs
-- ============================================================================
create or replace function public.send_friend_request(
  p_target_user_id uuid,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  low_id uuid;
  high_id uuid;
  existing_row public.friendships;
  clean_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  result_row public.friendships;
  notif_enabled boolean;
  was_cross_accept boolean := false;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_target_user_id is null or p_target_user_id = current_user_id then
    raise exception 'Cannot send a friend request to yourself' using errcode = '22023';
  end if;
  if clean_note is not null and pg_catalog.char_length(clean_note) > 160 then
    raise exception 'Friend request message must be 160 characters or fewer' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_target_user_id) then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  if private.is_user_blocked_between(current_user_id, p_target_user_id) then
    raise exception 'Cannot send friend request because one user blocked the other' using errcode = '42501';
  end if;

  low_id := least(current_user_id, p_target_user_id);
  high_id := greatest(current_user_id, p_target_user_id);

  -- Serialize concurrent sends / cross-requests on this pair
  select * into existing_row
  from public.friendships
  where user_low = low_id and user_high = high_id
  for update;

  if found then
    if existing_row.status = 'accepted' then
      return pg_catalog.jsonb_build_object('friendship', pg_catalog.to_jsonb(existing_row), 'outcome', 'already_friends');
    end if;

    -- Cross-request: target already sent a pending request to caller -> auto-accept!
    if existing_row.status = 'pending' and existing_row.requester_id = p_target_user_id then
      update public.friendships
      set status = 'accepted',
          responded_at = pg_catalog.now(),
          updated_at = pg_catalog.now()
      where id = existing_row.id
      returning * into result_row;

      was_cross_accept := true;
    elsif existing_row.status = 'pending' and existing_row.requester_id = current_user_id then
      return pg_catalog.jsonb_build_object('friendship', pg_catalog.to_jsonb(existing_row), 'outcome', 'already_pending');
    else
      if not private.user_allows_friend_requests(p_target_user_id) then
        raise exception 'FRIEND_REQUESTS_DISABLED' using errcode = '42501';
      end if;

      update public.friendships
      set requester_id = current_user_id,
          addressee_id = p_target_user_id,
          status = 'pending',
          note = clean_note,
          responded_at = null,
          created_at = pg_catalog.now(),
          updated_at = pg_catalog.now()
      where id = existing_row.id
      returning * into result_row;
    end if;
  else
    if not private.user_allows_friend_requests(p_target_user_id) then
      raise exception 'FRIEND_REQUESTS_DISABLED' using errcode = '42501';
    end if;

    insert into public.friendships (
      user_low,
      user_high,
      requester_id,
      addressee_id,
      status,
      note
    )
    values (
      low_id,
      high_id,
      current_user_id,
      p_target_user_id,
      'pending',
      clean_note
    )
    returning * into result_row;
  end if;

  if was_cross_accept then
    update public.conversations
    set inbox_status = 'normal'
    where kind = 'direct'
      and direct_user_low = low_id
      and direct_user_high = high_id
      and inbox_status = 'request';
  end if;

  select coalesce(ups.friend_request_notifications_enabled, true)
    into notif_enabled
  from public.user_privacy_settings as ups
  where ups.user_id = p_target_user_id;

  if coalesce(notif_enabled, true) then
    insert into public.user_notifications (
      user_id,
      actor_id,
      kind,
      reference_id,
      body
    )
    values (
      p_target_user_id,
      current_user_id,
      case when was_cross_accept then 'friend_accepted' else 'friend_request' end,
      result_row.id,
      clean_note
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'friendship', pg_catalog.to_jsonb(result_row),
    'outcome', case when was_cross_accept then 'cross_accepted' else 'sent' end
  );
end;
$$;

revoke all on function public.send_friend_request(uuid, text) from public, anon;
grant execute on function public.send_friend_request(uuid, text) to authenticated;

create or replace function public.respond_friend_request(
  p_request_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  existing_row public.friendships;
  result_row public.friendships;
  notif_enabled boolean;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_action not in ('accept', 'decline') then
    raise exception 'Invalid response action' using errcode = '22023';
  end if;

  select * into existing_row
  from public.friendships
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Friend request not found' using errcode = 'P0002';
  end if;
  if existing_row.addressee_id <> current_user_id then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if existing_row.status <> 'pending' then
    return pg_catalog.jsonb_build_object('friendship', pg_catalog.to_jsonb(existing_row));
  end if;

  if p_action = 'accept' and private.is_user_blocked_between(existing_row.requester_id, existing_row.addressee_id) then
    raise exception 'Cannot accept friend request while blocked' using errcode = '42501';
  end if;

  update public.friendships
  set status = case when p_action = 'accept' then 'accepted' else 'declined' end,
      responded_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  where id = existing_row.id
  returning * into result_row;

  if p_action = 'accept' then
    update public.conversations
    set inbox_status = 'normal'
    where kind = 'direct'
      and direct_user_low = existing_row.user_low
      and direct_user_high = existing_row.user_high
      and inbox_status = 'request';

    select coalesce(ups.friend_request_notifications_enabled, true)
      into notif_enabled
    from public.user_privacy_settings as ups
    where ups.user_id = existing_row.requester_id;

    if coalesce(notif_enabled, true) then
      insert into public.user_notifications (
        user_id,
        actor_id,
        kind,
        reference_id
      )
      values (
        existing_row.requester_id,
        current_user_id,
        'friend_accepted',
        result_row.id
      );
    end if;
  end if;

  return pg_catalog.jsonb_build_object('friendship', pg_catalog.to_jsonb(result_row));
end;
$$;

revoke all on function public.respond_friend_request(uuid, text) from public, anon;
grant execute on function public.respond_friend_request(uuid, text) to authenticated;

create or replace function public.cancel_friend_request(p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  low_id uuid;
  high_id uuid;
  result_row public.friendships;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_target_user_id is null or p_target_user_id = current_user_id then
    raise exception 'Invalid target user' using errcode = '22023';
  end if;

  low_id := least(current_user_id, p_target_user_id);
  high_id := greatest(current_user_id, p_target_user_id);

  update public.friendships
  set status = 'cancelled',
      responded_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  where user_low = low_id
    and user_high = high_id
    and requester_id = current_user_id
    and status = 'pending'
  returning * into result_row;

  return pg_catalog.jsonb_build_object('friendship', pg_catalog.to_jsonb(result_row));
end;
$$;

revoke all on function public.cancel_friend_request(uuid) from public, anon;
grant execute on function public.cancel_friend_request(uuid) to authenticated;

create or replace function public.unfriend_user(p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  low_id uuid;
  high_id uuid;
  result_row public.friendships;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_target_user_id is null or p_target_user_id = current_user_id then
    raise exception 'Invalid target user' using errcode = '22023';
  end if;

  low_id := least(current_user_id, p_target_user_id);
  high_id := greatest(current_user_id, p_target_user_id);

  update public.friendships
  set status = 'cancelled',
      responded_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  where user_low = low_id
    and user_high = high_id
    and status = 'accepted'
  returning * into result_row;

  return pg_catalog.jsonb_build_object('friendship', pg_catalog.to_jsonb(result_row));
end;
$$;

revoke all on function public.unfriend_user(uuid) from public, anon;
grant execute on function public.unfriend_user(uuid) to authenticated;

create or replace function public.accept_message_request(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  conv public.conversations;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_conversation_id is null or not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  select * into conv
  from public.conversations
  where id = p_conversation_id
  for update;

  if not found or conv.kind <> 'direct' then
    return;
  end if;

  if conv.inbox_status = 'request' and current_user_id is distinct from conv.request_initiator_id then
    update public.conversations
    set inbox_status = 'normal'
    where id = p_conversation_id;
  end if;
end;
$$;

revoke all on function public.accept_message_request(uuid) from public, anon;
grant execute on function public.accept_message_request(uuid) to authenticated;

create or replace function public.set_conversation_archived(
  p_conversation_id uuid,
  p_archived boolean
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  next_archived_at timestamptz := case when p_archived then pg_catalog.now() else null end;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_conversation_id is null or not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  update public.conversation_members
  set archived_at = next_archived_at
  where conversation_id = p_conversation_id
    and user_id = current_user_id;

  return next_archived_at;
end;
$$;

revoke all on function public.set_conversation_archived(uuid, boolean) from public, anon;
grant execute on function public.set_conversation_archived(uuid, boolean) to authenticated;

create or replace function public.get_target_privacy_hints(p_target_user_id uuid)
returns table (
  allows_friend_requests boolean,
  allows_stranger_messages boolean,
  are_friends boolean,
  is_blocked boolean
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

  return query
  select
    private.user_allows_friend_requests(p_target_user_id),
    private.user_allows_messages(p_target_user_id, current_user_id),
    private.are_friends(current_user_id, p_target_user_id),
    private.is_user_blocked_between(current_user_id, p_target_user_id);
end;
$$;

revoke all on function public.get_target_privacy_hints(uuid) from public, anon;
grant execute on function public.get_target_privacy_hints(uuid) to authenticated;

-- ============================================================================
-- 9. Call Restrictions for Non-Friends / Message Requests
-- ============================================================================
create or replace function public.can_start_conversation_call(target_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversations as conversation
    where conversation.id = target_conversation_id
      and conversation.dissolved_at is null
      and exists (
        select 1 from public.conversation_members as caller
        where caller.conversation_id = conversation.id
          and caller.user_id = (select auth.uid())
      )
      and (
        (
          conversation.kind = 'direct'
          and conversation.inbox_status = 'normal'
          and private.are_friends(conversation.direct_user_low, conversation.direct_user_high)
          and not private.is_user_blocked_between(
            conversation.direct_user_low,
            conversation.direct_user_high
          )
          and exists (
            select 1 from public.conversation_members as recipient
            where recipient.conversation_id = conversation.id
              and recipient.user_id <> (select auth.uid())
              and private.user_allows_calls(recipient.user_id)
          )
        )
        or (
          conversation.kind = 'group'
          and exists (
            select 1 from public.conversation_members as recipient
            where recipient.conversation_id = conversation.id
              and recipient.user_id <> (select auth.uid())
              and not private.is_user_blocked_between((select auth.uid()), recipient.user_id)
              and private.user_allows_calls(recipient.user_id)
          )
        )
      )
  );
$$;

revoke all on function public.can_start_conversation_call(uuid) from public, anon;
grant execute on function public.can_start_conversation_call(uuid) to authenticated;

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
      and (
        coalesce(
          realtime.messages.payload #>> '{payload,type}',
          realtime.messages.payload ->> 'type',
          ''
        ) <> 'invite'
        or (
          private.user_allows_calls(pg_catalog.split_part(realtime.topic(), ':', 2)::uuid)
          and (
            private.are_friends(
              (select auth.uid()),
              pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
            )
            or exists (
              select 1
              from public.conversations as g
              join public.conversation_members as gm1
                on gm1.conversation_id = g.id and gm1.user_id = (select auth.uid())
              join public.conversation_members as gm2
                on gm2.conversation_id = g.id and gm2.user_id = pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
              where g.kind = 'group'
                and g.dissolved_at is null
            )
          )
        )
      )
      and not private.is_user_blocked_between(
        (select auth.uid()),
        pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
      )
      when realtime.topic() ~* '^chat-call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_conversation_member(
        pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
      )
      and exists (
        select 1
        from public.conversations as conversation
        where conversation.id = pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
          and conversation.dissolved_at is null
          and (
            conversation.kind <> 'direct'
            or (
              conversation.inbox_status = 'normal'
              and private.are_friends(conversation.direct_user_low, conversation.direct_user_high)
              and not private.is_user_blocked_between(
                conversation.direct_user_low,
                conversation.direct_user_high
              )
            )
          )
      )
      and (
        coalesce(
          realtime.messages.payload #>> '{payload,type}',
          realtime.messages.payload ->> 'type',
          ''
        ) <> 'invite'
        or exists (
          select 1
          from public.conversations as conversation
          join public.conversation_members as recipient
            on recipient.conversation_id = conversation.id
           and recipient.user_id <> (select auth.uid())
          where conversation.id = pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
            and not private.is_user_blocked_between((select auth.uid()), recipient.user_id)
            and recipient.user_id::text = coalesce(
              realtime.messages.payload #>> '{payload,to}',
              realtime.messages.payload ->> 'to',
              recipient.user_id::text
            )
            and private.user_allows_calls(recipient.user_id)
        )
      )
      else false
    end
  );

-- ============================================================================
-- 10. Push Targets: Respect Archives (auto-muted), Message Requests & Friend Alerts
-- ============================================================================
drop function if exists public.get_push_targets_for_conversation(uuid, boolean, uuid);

create or replace function public.get_push_targets_for_conversation(
  p_conversation_id uuid,
  p_is_call boolean default false,
  p_target_user_id uuid default null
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
      p_is_call
      or (
        cm.archived_at is null
        and (cm.muted_until is null or cm.muted_until <= pg_catalog.now())
        and coalesce(cp.muted, false) = false
        and (
          c.kind <> 'direct'
          or c.inbox_status <> 'request'
          or cm.user_id = c.request_initiator_id
          or coalesce(ups.message_request_notifications_enabled, true)
        )
      )
    )
    and (
      not p_is_call
      or private.user_allows_calls(cm.user_id)
    )
    and coalesce(ups.browser_notifications_enabled, true);
end;
$$;

revoke all on function public.get_push_targets_for_conversation(uuid, boolean, uuid) from public, anon;
grant execute on function public.get_push_targets_for_conversation(uuid, boolean, uuid) to authenticated;

create or replace function public.get_friend_push_targets(p_target_user_id uuid)
returns table (
  recipient_user_id uuid,
  endpoint text,
  p256dh text,
  auth text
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

  if p_target_user_id is null or p_target_user_id = sender_id then
    return;
  end if;

  if private.is_user_blocked_between(sender_id, p_target_user_id) then
    return;
  end if;

  if not exists (
    select 1
    from public.friendships as f
    where f.user_low = least(sender_id, p_target_user_id)
      and f.user_high = greatest(sender_id, p_target_user_id)
      and f.status in ('pending', 'accepted')
  ) then
    return;
  end if;

  return query
  select
    ps.user_id as recipient_user_id,
    ps.endpoint,
    ps.p256dh,
    ps.auth
  from public.push_subscriptions as ps
  left join public.user_privacy_settings as ups
    on ups.user_id = ps.user_id
  where ps.user_id = p_target_user_id
    and coalesce(ups.browser_notifications_enabled, true)
    and coalesce(ups.friend_request_notifications_enabled, true);
end;
$$;

revoke all on function public.get_friend_push_targets(uuid) from public, anon;
grant execute on function public.get_friend_push_targets(uuid) to authenticated;

notify pgrst, 'reload schema';
