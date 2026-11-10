with ranked_reactions as (
  select
    id,
    pg_catalog.row_number() over (
      partition by message_id, user_id
      order by created_at desc, id desc
    ) as reaction_rank
  from public.message_reactions
)
delete from public.message_reactions as reaction
using ranked_reactions as ranked
where reaction.id = ranked.id
  and ranked.reaction_rank > 1;

alter table public.message_reactions
  drop constraint if exists message_reactions_one_per_user_emoji;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.message_reactions'::regclass
      and conname = 'message_reactions_one_per_user'
  ) then
    alter table public.message_reactions
      add constraint message_reactions_one_per_user
      unique (message_id, user_id);
  end if;
end;
$$;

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
    from public.conversation_members as member
    where member.conversation_id = p_conversation_id
      and member.user_id = current_user_id
  ) then
    raise exception 'Conversation membership required' using errcode = '42501';
  end if;

  perform 1
  from public.messages as message
  where message.id = p_message_id
    and message.conversation_id = p_conversation_id
    and message.recalled_at is null
  for update;

  if not found then
    raise exception 'Message is unavailable';
  end if;

  select count(*)::integer
    into current_count
  from public.message_reactions as reaction
  where reaction.message_id = p_message_id
    and reaction.reaction_emoji = p_reaction_emoji
    and reaction.user_id <> current_user_id;

  if current_count >= 999 then
    return 999;
  end if;

  delete from public.message_reactions as reaction
  where reaction.message_id = p_message_id
    and reaction.user_id = current_user_id;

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

notify pgrst, 'reload schema';
