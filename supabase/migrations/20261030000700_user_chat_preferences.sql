create table public.user_chat_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  quick_reaction_emojis text[] not null default array['🥰', '😂', '❤️', '👍', '🙏', '🎉'],
  updated_at timestamptz not null default pg_catalog.now(),
  constraint user_chat_preferences_reaction_count
    check (pg_catalog.cardinality(quick_reaction_emojis) between 1 and 8),
  constraint user_chat_preferences_reaction_values
    check (array_position(quick_reaction_emojis, null) is null)
);

create trigger user_chat_preferences_set_updated_at
before update on public.user_chat_preferences
for each row execute function private.set_updated_at();

alter table public.user_chat_preferences enable row level security;
revoke all on table public.user_chat_preferences from anon, authenticated;
grant select, insert, update (user_id, quick_reaction_emojis)
  on public.user_chat_preferences to authenticated;

create policy user_chat_preferences_read_self
  on public.user_chat_preferences for select to authenticated
  using (user_id = (select auth.uid()));

create policy user_chat_preferences_insert_self
  on public.user_chat_preferences for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy user_chat_preferences_update_self
  on public.user_chat_preferences for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_chat_preferences'
  ) then
    alter publication supabase_realtime add table public.user_chat_preferences;
  end if;
end;
$$;
