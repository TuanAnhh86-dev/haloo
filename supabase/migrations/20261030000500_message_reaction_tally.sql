-- Reactions are recorded as individual taps so repeated taps increase the
-- message's reaction tally instead of removing the sender's previous reaction.
alter table public.message_reactions
  drop constraint if exists message_reactions_one_per_user;

create index if not exists message_reactions_message_emoji_created_idx
  on public.message_reactions (message_id, reaction_emoji, created_at desc);

alter table public.message_reactions enable row level security;
revoke update, delete on table public.message_reactions from authenticated;
grant select, insert on table public.message_reactions to authenticated;

notify pgrst, 'reload schema';
