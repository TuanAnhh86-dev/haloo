-- Persist per-member delivery acknowledgements so the sender can distinguish
-- a message saved by Haloo (one check) from one received by another member (two checks).
alter table public.messages
  add constraint messages_conversation_id_id_unique unique (conversation_id, id);

create table public.message_receipts (
  conversation_id uuid not null,
  message_id uuid not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  delivered_at timestamptz not null default pg_catalog.now(),
  primary key (message_id, user_id),
  constraint message_receipts_message_fk
    foreign key (conversation_id, message_id)
    references public.messages (conversation_id, id) on delete cascade,
  constraint message_receipts_member_fk
    foreign key (conversation_id, user_id)
    references public.conversation_members (conversation_id, user_id) on delete cascade
);

create index message_receipts_conversation_user_idx
  on public.message_receipts (conversation_id, user_id, message_id);

alter table public.message_receipts enable row level security;

revoke all on table public.message_receipts from anon, authenticated;
grant select, insert on public.message_receipts to authenticated;

create policy message_receipts_read_conversation_members
  on public.message_receipts
  for select
  to authenticated
  using ((select private.is_conversation_member(conversation_id)));

create policy message_receipts_insert_own_delivery
  on public.message_receipts
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
    and exists (
      select 1
      from public.messages as message
      where message.id = message_receipts.message_id
        and message.conversation_id = message_receipts.conversation_id
        and message.sender_id is distinct from (select auth.uid())
    )
  );

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    raise exception 'Supabase Realtime publication is missing';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'message_receipts'
  ) then
    alter publication supabase_realtime add table public.message_receipts;
  end if;
end;
$$;
