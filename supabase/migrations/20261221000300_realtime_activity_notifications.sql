-- Expand the in-app notification feed without changing existing columns or rows.
alter table public.user_notifications
  drop constraint if exists user_notifications_kind_check;

alter table public.user_notifications
  add constraint user_notifications_kind_check
  check (kind in (
    'friend_request', 'friend_accepted', 'message_request',
    'group_join_request', 'mention', 'missed_call'
  ));

create or replace function private.notify_group_join_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  group_title text;
begin
  if new.status <> 'pending' then return new; end if;

  select coalesce(nullif(pg_catalog.btrim(c.title), ''), 'nhóm')
    into group_title
  from public.conversations as c
  where c.id = new.conversation_id;

  insert into public.user_notifications (
    user_id, actor_id, kind, reference_id, conversation_id, body
  )
  select distinct cm.user_id, new.invited_by, 'group_join_request', new.id,
    new.conversation_id,
    pg_catalog.concat('có yêu cầu tham gia ', coalesce(group_title, 'nhóm'))
  from public.conversation_members as cm
  join public.conversations as c on c.id = cm.conversation_id
  where cm.conversation_id = new.conversation_id
    and (cm.role = 'admin' or c.created_by = cm.user_id)
    and cm.user_id <> new.invited_by;

  return new;
end;
$$;

revoke all on function private.notify_group_join_request() from public, anon, authenticated;
drop trigger if exists group_join_request_notify_admins on public.group_join_requests;
create trigger group_join_request_notify_admins
after insert on public.group_join_requests
for each row execute function private.notify_group_join_request();

create or replace function private.notify_message_mentions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sender_id is null or new.mentions is null then return new; end if;

  insert into public.user_notifications (
    user_id, actor_id, kind, reference_id, conversation_id, body
  )
  select distinct mentioned.user_id, new.sender_id, 'mention', new.id,
    new.conversation_id, 'đã nhắc đến bạn trong đoạn chat'
  from pg_catalog.unnest(new.mentions) as mentioned(user_id)
  where mentioned.user_id <> new.sender_id;

  return new;
end;
$$;

revoke all on function private.notify_message_mentions() from public, anon, authenticated;
drop trigger if exists messages_notify_mentions on public.messages;
create trigger messages_notify_mentions
after insert on public.messages
for each row execute function private.notify_message_mentions();

create or replace function private.notify_missed_calls()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'missed' or old.status = 'missed' then return new; end if;

  if new.callee_id is not null then
    insert into public.user_notifications (
      user_id, actor_id, kind, reference_id, conversation_id, body
    ) values (
      new.callee_id, new.caller_id, 'missed_call', new.id, new.conversation_id,
      case when new.call_type = 'video' then 'cuộc gọi video nhỡ' else 'cuộc gọi thoại nhỡ' end
    );
  else
    insert into public.user_notifications (
      user_id, actor_id, kind, reference_id, conversation_id, body
    )
    select cm.user_id, new.caller_id, 'missed_call', new.id, new.conversation_id,
      case when new.call_type = 'video' then 'cuộc gọi nhóm video nhỡ' else 'cuộc gọi nhóm thoại nhỡ' end
    from public.conversation_members as cm
    where cm.conversation_id = new.conversation_id
      and cm.user_id <> new.caller_id;
  end if;

  return new;
end;
$$;

revoke all on function private.notify_missed_calls() from public, anon, authenticated;
drop trigger if exists call_sessions_notify_missed on public.call_sessions;
create trigger call_sessions_notify_missed
after update of status on public.call_sessions
for each row execute function private.notify_missed_calls();

notify pgrst, 'reload schema';
