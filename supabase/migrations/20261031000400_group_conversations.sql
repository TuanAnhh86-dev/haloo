-- Support group conversations with title, avatar_url, and RPC creation function.

alter table public.conversations
  add column if not exists title text,
  add column if not exists avatar_url text;

-- Function to safely create a group conversation with members
create or replace function public.create_group_conversation(
  group_name text,
  member_ids uuid[],
  group_avatar_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  new_conversation_id uuid;
  clean_name text;
  candidate_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  clean_name := nullif(pg_catalog.btrim(group_name), '');
  if clean_name is null then
    clean_name := 'Nhóm trò chuyện';
  end if;

  -- Create group conversation
  insert into public.conversations (
    kind,
    created_by,
    title,
    avatar_url
  )
  values (
    'group',
    current_user_id,
    clean_name,
    group_avatar_url
  )
  returning id into new_conversation_id;

  -- Add the creator as admin
  insert into public.conversation_members (conversation_id, user_id, role)
  values (new_conversation_id, current_user_id, 'admin')
  on conflict (conversation_id, user_id) do nothing;

  -- Add all selected members
  if member_ids is not null then
    foreach candidate_id in array member_ids loop
      if candidate_id is not null and candidate_id <> current_user_id and exists (
        select 1 from public.profiles where id = candidate_id
      ) then
        insert into public.conversation_members (conversation_id, user_id, role)
        values (new_conversation_id, candidate_id, 'member')
        on conflict (conversation_id, user_id) do nothing;
      end if;
    end loop;
  end if;

  return new_conversation_id;
end;
$$;

revoke all on function public.create_group_conversation(text, uuid[], text) from public, anon;
grant execute on function public.create_group_conversation(text, uuid[], text) to authenticated;

notify pgrst, 'reload schema';

