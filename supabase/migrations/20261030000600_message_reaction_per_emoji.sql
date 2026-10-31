-- Store one reaction per user, message, and emoji. Earlier migrations either
-- limited users to one emoji or temporarily allowed duplicate tap rows.
-- Keep a private rollback copy, then one deterministic row for every distinct
-- user/message/emoji tuple in the live table.
create table private.message_reactions_pre_per_emoji_20261030 as
select * from public.message_reactions;
revoke all on table private.message_reactions_pre_per_emoji_20261030
  from public, anon, authenticated;

with ranked_reactions as (
  select
    id,
    pg_catalog.row_number() over (
      partition by message_id, user_id, reaction_emoji
      order by created_at, id
    ) as duplicate_rank
  from public.message_reactions
)
delete from public.message_reactions as reaction
using ranked_reactions as ranked
where reaction.id = ranked.id
  and ranked.duplicate_rank > 1;

alter table public.message_reactions
  drop constraint if exists message_reactions_one_per_user;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.message_reactions'::regclass
      and conname = 'message_reactions_one_per_user_emoji'
  ) then
    alter table public.message_reactions
      add constraint message_reactions_one_per_user_emoji
      unique (message_id, user_id, reaction_emoji);
  end if;
end;
$$;

drop policy if exists message_reactions_update_self on public.message_reactions;

create index if not exists message_reactions_message_emoji_user_idx
  on public.message_reactions (message_id, reaction_emoji, user_id);

alter table public.message_reactions enable row level security;
revoke update on table public.message_reactions from authenticated;
revoke update (reaction_emoji) on table public.message_reactions from authenticated;
grant select, insert, delete on table public.message_reactions to authenticated;

notify pgrst, 'reload schema';
