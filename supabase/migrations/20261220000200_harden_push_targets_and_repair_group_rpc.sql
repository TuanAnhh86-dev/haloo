-- Keep Web Push subscription credentials behind the server-only service role.
-- These helpers expose endpoint/key material and must never be callable by a
-- browser session, even when that session is a conversation member or friend.

-- Drop the replacement signature too so this migration can be retried after a
-- partial/manual application that already created it.
drop function if exists public.get_push_targets_for_conversation(uuid, boolean, uuid, uuid, uuid[]);
drop function if exists public.get_push_targets_for_conversation(uuid, boolean, uuid, uuid[]);
drop function if exists public.get_push_targets_for_conversation(uuid, boolean, uuid);

create function public.get_push_targets_for_conversation(
  p_conversation_id uuid,
  p_is_call boolean,
  p_target_user_id uuid,
  p_sender_user_id uuid,
  p_mentioned_user_ids uuid[]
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
begin
  if p_sender_user_id is null then
    raise exception 'Sender is required' using errcode = '22023';
  end if;

  if p_conversation_id is null or not exists (
    select 1
    from public.conversation_members as sender_membership
    where sender_membership.conversation_id = p_conversation_id
      and sender_membership.user_id = p_sender_user_id
  ) then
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
    and cm.user_id <> p_sender_user_id
    and (p_target_user_id is null or cm.user_id = p_target_user_id)
    and not private.is_user_blocked_between(p_sender_user_id, cm.user_id)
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

revoke all on function public.get_push_targets_for_conversation(uuid, boolean, uuid, uuid, uuid[])
  from public, anon, authenticated;
grant execute on function public.get_push_targets_for_conversation(uuid, boolean, uuid, uuid, uuid[])
  to service_role;

drop function if exists public.get_friend_push_targets(uuid, uuid);
drop function if exists public.get_friend_push_targets(uuid);

create function public.get_friend_push_targets(
  p_sender_user_id uuid,
  p_target_user_id uuid
)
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
begin
  if p_sender_user_id is null or p_target_user_id is null
    or p_target_user_id = p_sender_user_id
    or private.is_user_blocked_between(p_sender_user_id, p_target_user_id)
  then
    return;
  end if;

  if not exists (
    select 1
    from public.friendships as f
    where f.user_low = least(p_sender_user_id, p_target_user_id)
      and f.user_high = greatest(p_sender_user_id, p_target_user_id)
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

revoke all on function public.get_friend_push_targets(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_friend_push_targets(uuid, uuid) to service_role;

-- Expired subscription pruning is also an administrative operation. Previously
-- any signed-in user could delete another user's registration by endpoint.
revoke all on function public.prune_expired_push_subscription(text)
  from public, anon, authenticated;
grant execute on function public.prune_expired_push_subscription(text) to service_role;

-- Prevent callers from changing a call's identity fields after insertion. In
-- particular, changing callee_id to NULL used to expose a direct-call SDP row
-- to every member of the conversation through the group-call policies.
revoke update on table public.call_sessions from authenticated;
grant update (status, offer_sdp, answer_sdp, ended_at)
  on table public.call_sessions to authenticated;

-- Direct message inserts may only store mentions of actual conversation
-- members, so malformed IDs cannot be used to target arbitrary accounts.
drop policy if exists messages_insert_as_member on public.messages;
create policy messages_insert_as_member
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
    and (
      mentions is null
      or not exists (
        select 1
        from pg_catalog.unnest(messages.mentions) as mentioned(user_id)
        where mentioned.user_id is null
          or mentioned.user_id = (select auth.uid())
          or not exists (
            select 1
            from public.conversation_members as cm
            where cm.conversation_id = messages.conversation_id
              and cm.user_id = mentioned.user_id
          )
      )
    )
  );

drop policy if exists call_sessions_insert_caller on public.call_sessions;
create policy call_sessions_insert_caller
  on public.call_sessions
  for insert
  to authenticated
  with check (
    caller_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
    and public.can_start_conversation_call(conversation_id)
    and exists (
      select 1
      from public.conversations as c
      where c.id = call_sessions.conversation_id
        and c.dissolved_at is null
        and (
          (c.kind = 'group' and call_sessions.callee_id is null)
          or (
            c.kind = 'direct'
            and call_sessions.callee_id = case
              when call_sessions.caller_id = c.direct_user_low then c.direct_user_high
              else c.direct_user_low
            end
          )
        )
    )
    and (
      call_sessions.callee_id is null
      or (
        call_sessions.callee_id <> call_sessions.caller_id
        and not private.is_user_blocked_between(
          call_sessions.caller_id,
          call_sessions.callee_id
        )
      )
    )
  );

-- PostgreSQL COALESCE is special syntax and cannot be schema-qualified. Repair
-- the already-created function body as well as the corrected source migration.
do $$
declare
  function_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.add_group_members(uuid,uuid[])'::pg_catalog.regprocedure
  )
  into function_definition;

  if pg_catalog.strpos(function_definition, 'pg_catalog.coalesce') > 0 then
    execute pg_catalog.replace(function_definition, 'pg_catalog.coalesce', 'coalesce');
  end if;

  select pg_catalog.pg_get_functiondef(
    'public.clear_conversation_for_me(uuid)'::pg_catalog.regprocedure
  )
  into function_definition;

  if pg_catalog.strpos(function_definition, 'pg_catalog.greatest') > 0 then
    execute pg_catalog.replace(function_definition, 'pg_catalog.greatest', 'greatest');
  end if;
end;
$$;

notify pgrst, 'reload schema';
