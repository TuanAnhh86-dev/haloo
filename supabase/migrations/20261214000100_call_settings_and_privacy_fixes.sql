-- Migration: Call signaling security/RLS fixes, read-receipt guard without breaking mute/clear,
-- 'nobody' call policy restoration, and persistent user preferences in user_privacy_settings.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_privacy_settings' and column_name = 'language'
  ) then
    alter table public.user_privacy_settings
      add column language text not null default 'vi';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_privacy_settings' and column_name = 'message_sound_enabled'
  ) then
    alter table public.user_privacy_settings
      add column message_sound_enabled boolean not null default true;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_privacy_settings' and column_name = 'browser_notifications_enabled'
  ) then
    alter table public.user_privacy_settings
      add column browser_notifications_enabled boolean not null default false;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_privacy_settings' and column_name = 'theme_preference'
  ) then
    alter table public.user_privacy_settings
      add column theme_preference text not null default 'system';
  end if;
end;
$$;

alter table public.user_privacy_settings
  drop constraint if exists user_privacy_settings_call_policy;

alter table public.user_privacy_settings
  add constraint user_privacy_settings_call_policy
    check (call_policy in ('everyone', 'friends', 'known', 'nobody'));

alter table public.user_privacy_settings
  drop constraint if exists user_privacy_settings_language_check;

alter table public.user_privacy_settings
  add constraint user_privacy_settings_language_check
    check (language in ('vi', 'en'));

alter table public.user_privacy_settings
  drop constraint if exists user_privacy_settings_theme_check;

alter table public.user_privacy_settings
  add constraint user_privacy_settings_theme_check
    check (theme_preference in ('dark', 'light', 'system'));

grant update (
  show_read_receipts,
  direct_message_policy,
  call_policy,
  discoverable,
  discoverable_by_phone,
  language,
  message_sound_enabled,
  browser_notifications_enabled,
  theme_preference
) on public.user_privacy_settings to authenticated;

-- Fix: Allow updating own conversation_members row (muted_until, cleared_at) even when
-- show_read_receipts = false, while strictly blocking direct last_read_at updates via trigger.
drop policy if exists conversation_members_update_own_read_marker on public.conversation_members;
create policy conversation_members_update_own_read_marker
  on public.conversation_members
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function private.guard_read_receipt_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  allows_read_receipts boolean;
begin
  if new.last_read_at is distinct from old.last_read_at
     and new.cleared_at is not distinct from old.cleared_at then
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

drop trigger if exists conversation_members_guard_read_receipts on public.conversation_members;
create trigger conversation_members_guard_read_receipts
before update on public.conversation_members
for each row execute function private.guard_read_receipt_update();

-- Keep get_or_create_direct_conversation consistent with 'friends' policy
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

  low_user_id := least(current_user_id, target_user_id);
  high_user_id := greatest(current_user_id, target_user_id);

  select conversation.id
    into result_conversation_id
  from public.conversations as conversation
  where conversation.kind = 'direct'
    and conversation.direct_user_low = low_user_id
    and conversation.direct_user_high = high_user_id;

  if result_conversation_id is null then
    if not private.user_allows_messages(target_user_id, current_user_id) then
      raise exception 'This user only accepts messages from friends'
        using errcode = '42501';
    end if;

    insert into public.conversations (
      kind, created_by, direct_user_low, direct_user_high
    )
    values ('direct', current_user_id, low_user_id, high_user_id)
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

-- Update can_start_conversation_call: direct requires call_policy & not blocked;
-- group allows calling if at least one other unblocked member accepts calls.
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

-- Fix Realtime broadcast policies on call channels:
-- Drop legacy chat_call_members_send_signals that bypassed block/call_policy checks via OR,
-- and fix chat-call:<id> to use is_conversation_member (instead of shares_conversation_with).
drop policy if exists chat_call_members_send_signals on realtime.messages;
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
        or private.user_allows_calls(pg_catalog.split_part(realtime.topic(), ':', 2)::uuid)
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
            or not private.is_user_blocked_between(
              conversation.direct_user_low,
              conversation.direct_user_high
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

notify pgrst, 'reload schema';
