-- Provide a server-timestamped RPC for per-user "Clear chat for me" (`cleared_at`)
-- so `cleared_at` matches database `created_at` ordering without client clock skew.

create or replace function public.clear_conversation_for_me(p_conversation_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_uid uuid := (select auth.uid());
  next_cleared_at timestamptz := pg_catalog.now();
  updated_id uuid;
begin
  if current_uid is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_id is null or not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  update public.conversation_members
     set cleared_at = next_cleared_at,
         last_read_at = pg_catalog.greatest(coalesce(last_read_at, next_cleared_at), next_cleared_at)
   where conversation_id = p_conversation_id
     and user_id = current_uid
   returning conversation_id into updated_id;

  if updated_id is null then
    raise exception 'Conversation membership not found' using errcode = '42501';
  end if;

  return next_cleared_at;
end;
$$;

revoke all on function public.clear_conversation_for_me(uuid) from public, anon;
grant execute on function public.clear_conversation_for_me(uuid) to authenticated;

notify pgrst, 'reload schema';
