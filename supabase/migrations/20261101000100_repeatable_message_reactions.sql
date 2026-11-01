-- Allow repeated taps for the same emoji and cap each message/emoji tally at 999.
alter table public.message_reactions
  drop constraint if exists message_reactions_one_per_user_emoji;

drop policy if exists message_reactions_insert_self on public.message_reactions;
revoke insert on table public.message_reactions from authenticated;

create or replace function public.add_message_reaction(
  p_conversation_id uuid,
  p_message_id uuid,
  p_reaction_emoji text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  current_count integer;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not exists (
    select 1
    from public.conversation_members member
    where member.conversation_id = p_conversation_id
      and member.user_id = current_user_id
  ) then
    raise exception 'Conversation membership required' using errcode = '42501';
  end if;

  perform 1
  from public.messages message
  where message.id = p_message_id
    and message.conversation_id = p_conversation_id
    and message.recalled_at is null
  for update;

  if not found then
    raise exception 'Message is unavailable';
  end if;

  select count(*)::integer
    into current_count
  from public.message_reactions reaction
  where reaction.message_id = p_message_id
    and reaction.reaction_emoji = p_reaction_emoji;

  if current_count >= 999 then
    return 999;
  end if;

  insert into public.message_reactions (
    conversation_id,
    message_id,
    user_id,
    reaction_emoji
  )
  values (
    p_conversation_id,
    p_message_id,
    current_user_id,
    p_reaction_emoji
  );

  return current_count + 1;
end;
$$;

revoke all on function public.add_message_reaction(uuid, uuid, text) from public, anon;
grant execute on function public.add_message_reaction(uuid, uuid, text) to authenticated;

create or replace function public.remove_message_reaction(
  p_conversation_id uuid,
  p_message_id uuid,
  p_reaction_emoji text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  removed_count integer;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not exists (
    select 1
    from public.conversation_members member
    where member.conversation_id = p_conversation_id
      and member.user_id = current_user_id
  ) then
    raise exception 'Conversation membership required' using errcode = '42501';
  end if;

  perform 1
  from public.messages message
  where message.id = p_message_id
    and message.conversation_id = p_conversation_id
    and message.recalled_at is null
  for update;

  if not found then
    raise exception 'Message is unavailable';
  end if;

  delete from public.message_reactions reaction
  where reaction.conversation_id = p_conversation_id
    and reaction.message_id = p_message_id
    and reaction.user_id = current_user_id
    and reaction.reaction_emoji = p_reaction_emoji;
  get diagnostics removed_count = row_count;

  return removed_count;
end;
$$;

revoke all on function public.remove_message_reaction(uuid, uuid, text) from public, anon;
grant execute on function public.remove_message_reaction(uuid, uuid, text) to authenticated;

notify pgrst, 'reload schema';
