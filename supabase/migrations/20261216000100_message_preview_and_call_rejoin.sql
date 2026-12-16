-- Migration: Add show_message_preview preference to user_privacy_settings
-- and return recipient show_message_preview in get_push_targets_for_conversation.

alter table public.user_privacy_settings
  add column if not exists show_message_preview boolean not null default true;

update public.user_privacy_settings
set show_message_preview = true
where show_message_preview is null;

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
  show_message_preview boolean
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
    coalesce(ups.show_message_preview, true) as show_message_preview
  from public.conversation_members as cm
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
        (cm.muted_until is null or cm.muted_until <= pg_catalog.now())
        and coalesce(cp.muted, false) = false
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

notify pgrst, 'reload schema';
