create or replace function public.delete_group_conversation(
  p_conversation_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  member_role text;
  target_kind text;
  target_created_by uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_conversation_id is null then
    raise exception 'Conversation ID is required' using errcode = '22023';
  end if;

  select cm.role
  into member_role
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id = current_user_id;

  if member_role is null then
    raise exception 'Not a member of this conversation' using errcode = '42501';
  end if;

  select c.kind, c.created_by
  into target_kind, target_created_by
  from public.conversations c
  where c.id = p_conversation_id
  for update;

  if not found or target_kind is distinct from 'group' then
    raise exception 'Only group conversations can be dissolved' using errcode = '22023';
  end if;

  if not (
    target_created_by = current_user_id
    or (target_created_by is null and member_role = 'admin')
  ) then
    raise exception 'Only the group creator can dissolve this group' using errcode = '42501';
  end if;

  delete from public.conversations
  where id = p_conversation_id;
end;
$$;

create or replace function public.leave_group_conversation(
  p_conversation_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  member_role text;
  target_kind text;
  target_created_by uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_conversation_id is null then
    raise exception 'Conversation ID is required' using errcode = '22023';
  end if;

  select cm.role
  into member_role
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id = current_user_id;

  if member_role is null then
    raise exception 'Not a member of this conversation' using errcode = '42501';
  end if;

  select c.kind, c.created_by
  into target_kind, target_created_by
  from public.conversations c
  where c.id = p_conversation_id
  for share;

  if not found or target_kind is distinct from 'group' then
    raise exception 'Only group conversations can be left' using errcode = '22023';
  end if;

  if target_created_by = current_user_id then
    raise exception 'Group creator must dissolve the group instead of leaving' using errcode = '42501';
  end if;

  delete from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = current_user_id;
end;
$$;

revoke all on function public.delete_group_conversation(uuid) from public;
grant execute on function public.delete_group_conversation(uuid) to authenticated;

revoke all on function public.leave_group_conversation(uuid) from public;
grant execute on function public.leave_group_conversation(uuid) to authenticated;

notify pgrst, 'reload schema';
