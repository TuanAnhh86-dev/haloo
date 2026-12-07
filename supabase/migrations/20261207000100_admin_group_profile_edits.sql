create or replace function public.update_conversation_profile(
  p_conversation_id uuid,
  p_title text default null,
  p_avatar_path text default null,
  p_clear_avatar boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  conversation_kind text;
  current_user_role text;
  clean_title text;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select conversation.kind, member.role
    into conversation_kind, current_user_role
  from public.conversations as conversation
  join public.conversation_members as member
    on member.conversation_id = conversation.id
  where conversation.id = p_conversation_id
    and member.user_id = current_user_id;

  if not found then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;

  if conversation_kind <> 'group' then
    raise exception 'Only group profiles can be edited' using errcode = '42501';
  end if;

  if current_user_role <> 'admin' then
    raise exception 'Only group admins can edit the group profile' using errcode = '42501';
  end if;

  if p_title is not null then
    clean_title := pg_catalog.btrim(p_title);
    if pg_catalog.char_length(clean_title) not between 2 and 80 then
      raise exception 'Invalid conversation title' using errcode = '22023';
    end if;
  end if;

  if p_avatar_path is not null and not exists (
    select 1
    from storage.objects as object
    where object.bucket_id = 'haloo-chat-attachments'
      and object.name = p_avatar_path
      and pg_catalog.split_part(object.name, '/', 1) = p_conversation_id::text
      and pg_catalog.split_part(object.name, '/', 2) = current_user_id::text
  ) then
    raise exception 'Conversation image is unavailable' using errcode = '22023';
  end if;

  update public.conversations
  set title = coalesce(clean_title, title),
      avatar_path = case
        when p_clear_avatar then null
        when p_avatar_path is not null then p_avatar_path
        else avatar_path
      end
  where id = p_conversation_id;
end;
$$;

revoke all on function public.update_conversation_profile(uuid, text, text, boolean)
  from public, anon;
grant execute on function public.update_conversation_profile(uuid, text, text, boolean)
  to authenticated;

notify pgrst, 'reload schema';
