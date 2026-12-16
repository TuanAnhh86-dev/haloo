-- Hardening migration from full codebase audit:
-- 1. Enforce friendship & normal inbox check on call push targets (`get_push_targets_for_conversation`).
-- 2. Enforce call_sessions role & terminal status transition guards (`call_sessions_update_participants`).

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
    and coalesce(ups.browser_notifications_enabled, true);
end;
$$;

revoke all on function public.get_push_targets_for_conversation(uuid, boolean, uuid) from public, anon;
grant execute on function public.get_push_targets_for_conversation(uuid, boolean, uuid) to authenticated;

drop policy if exists call_sessions_update_participants on public.call_sessions;
create policy call_sessions_update_participants
  on public.call_sessions
  for update
  to authenticated
  using (
    caller_id = (select auth.uid())
    or callee_id = (select auth.uid())
    or (
      callee_id is null
      and private.is_conversation_member(conversation_id)
    )
  )
  with check (
    (
      caller_id = (select auth.uid())
      or callee_id = (select auth.uid())
      or (
        callee_id is null
        and private.is_conversation_member(conversation_id)
      )
    )
    and (
      -- Callers cannot self-accept their own 1-1 ringing call
      caller_id <> (select auth.uid())
      or status <> 'accepted'
      or callee_id is null
    )
  );

create or replace function private.guard_call_session_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Prevent terminal call sessions from reverting back to ringing or accepted.
  if old.status in ('declined', 'missed', 'ended')
     and new.status in ('ringing', 'accepted') then
    raise exception 'Cannot transition closed call session back to %', new.status
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_call_session_transition() from public, anon, authenticated;

drop trigger if exists call_sessions_guard_transition on public.call_sessions;
create trigger call_sessions_guard_transition
before update on public.call_sessions
for each row execute function private.guard_call_session_transition();

notify pgrst, 'reload schema';
