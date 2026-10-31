-- Add message interactions without removing or rewriting existing chat data.
alter table public.messages
  add column if not exists reply_to_message_id uuid,
  add column if not exists forwarded_from_message_id uuid,
  add column if not exists recalled_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.messages'::regclass
      and conname = 'messages_reply_same_conversation_fk'
  ) then
    alter table public.messages
      add constraint messages_reply_same_conversation_fk
      foreign key (conversation_id, reply_to_message_id)
      references public.messages (conversation_id, id)
      on delete set null (reply_to_message_id);
  end if;
end;
$$;

create index if not exists messages_forwarded_from_idx
  on public.messages (forwarded_from_message_id)
  where forwarded_from_message_id is not null;

grant update (recalled_at) on public.messages to authenticated;
grant update (reply_to_message_id) on public.messages to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.messages'::regclass
      and polname = 'messages_sender_recall_own'
  ) then
    create policy messages_sender_recall_own
      on public.messages for update to authenticated
      using (
        sender_id = (select auth.uid())
        and recalled_at is null
        and (select private.is_conversation_member(conversation_id))
      )
      with check (
        sender_id = (select auth.uid())
        and recalled_at is not null
        and (select private.is_conversation_member(conversation_id))
      );
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.messages'::regclass
      and polname = 'messages_sender_set_reply_own'
  ) then
    create policy messages_sender_set_reply_own
      on public.messages for update to authenticated
      using (
        sender_id = (select auth.uid())
        and recalled_at is null
        and (select private.is_conversation_member(conversation_id))
      )
      with check (
        sender_id = (select auth.uid())
        and recalled_at is null
        and (reply_to_message_id is null or exists (
          select 1 from public.messages original
          where original.id = reply_to_message_id
            and original.conversation_id = messages.conversation_id
        ))
        and (select private.is_conversation_member(conversation_id))
      );
  end if;
end;
$$;

create table if not exists public.message_reactions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  message_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reaction_emoji text not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint message_reactions_message_fk
    foreign key (conversation_id, message_id)
    references public.messages (conversation_id, id) on delete cascade,
  constraint message_reactions_member_fk
    foreign key (conversation_id, user_id)
    references public.conversation_members (conversation_id, user_id) on delete cascade,
  constraint message_reactions_emoji_allowed check (
    reaction_emoji in ('❤️', '😂', '😮', '😢', '😡', '👍')
    or reaction_emoji ~ '^.{1,16}$'
  ),
  constraint message_reactions_one_per_user unique (message_id, user_id)
);

create index if not exists message_reactions_conversation_message_idx
  on public.message_reactions (conversation_id, message_id);

alter table public.message_reactions enable row level security;
revoke all on table public.message_reactions from anon, authenticated;
grant select, insert, update (reaction_emoji), delete on public.message_reactions to authenticated;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='public.message_reactions'::regclass and polname='message_reactions_read_members') then
    create policy message_reactions_read_members on public.message_reactions for select to authenticated
      using ((select private.is_conversation_member(conversation_id)));
  end if;
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='public.message_reactions'::regclass and polname='message_reactions_insert_self') then
    create policy message_reactions_insert_self on public.message_reactions for insert to authenticated
      with check (user_id=(select auth.uid()) and (select private.is_conversation_member(conversation_id))
        and exists (select 1 from public.messages m where m.id=message_reactions.message_id and m.conversation_id=message_reactions.conversation_id and m.recalled_at is null));
  end if;
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='public.message_reactions'::regclass and polname='message_reactions_update_self') then
    create policy message_reactions_update_self on public.message_reactions for update to authenticated
      using (user_id=(select auth.uid()) and (select private.is_conversation_member(conversation_id)))
      with check (user_id=(select auth.uid()) and (select private.is_conversation_member(conversation_id)));
  end if;
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='public.message_reactions'::regclass and polname='message_reactions_delete_self') then
    create policy message_reactions_delete_self on public.message_reactions for delete to authenticated
      using (user_id=(select auth.uid()) and (select private.is_conversation_member(conversation_id)));
  end if;
end;
$$;

create table if not exists public.conversation_pins (
  conversation_id uuid not null,
  message_id uuid not null,
  pinned_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (conversation_id, message_id),
  constraint conversation_pins_message_fk
    foreign key (conversation_id, message_id)
    references public.messages (conversation_id, id) on delete cascade,
  constraint conversation_pins_member_fk
    foreign key (conversation_id, pinned_by)
    references public.conversation_members (conversation_id, user_id) on delete cascade
);

create index if not exists conversation_pins_order_idx
  on public.conversation_pins (conversation_id, created_at desc);

alter table public.conversation_pins enable row level security;
revoke all on table public.conversation_pins from anon, authenticated;
grant select, insert, delete on public.conversation_pins to authenticated;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='public.conversation_pins'::regclass and polname='conversation_pins_read_members') then
    create policy conversation_pins_read_members on public.conversation_pins for select to authenticated
      using ((select private.is_conversation_member(conversation_id)));
  end if;
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='public.conversation_pins'::regclass and polname='conversation_pins_insert_members') then
    create policy conversation_pins_insert_members on public.conversation_pins for insert to authenticated
      with check (pinned_by=(select auth.uid()) and (select private.is_conversation_member(conversation_id))
        and exists (select 1 from public.messages m where m.id=conversation_pins.message_id and m.conversation_id=conversation_pins.conversation_id and m.recalled_at is null));
  end if;
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='public.conversation_pins'::regclass and polname='conversation_pins_delete_authorized') then
    create policy conversation_pins_delete_authorized on public.conversation_pins for delete to authenticated
      using ((select private.is_conversation_member(conversation_id)) and (
        pinned_by=(select auth.uid()) or exists (
          select 1 from public.conversation_members member
          where member.conversation_id=conversation_pins.conversation_id
            and member.user_id=(select auth.uid()) and member.role='admin'
        )
      ));
  end if;
end;
$$;

create table if not exists public.message_hidden_for_users (
  conversation_id uuid not null,
  message_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  hidden_at timestamptz not null default pg_catalog.now(),
  primary key (message_id, user_id),
  constraint message_hidden_message_fk
    foreign key (conversation_id, message_id)
    references public.messages (conversation_id, id) on delete cascade,
  constraint message_hidden_member_fk
    foreign key (conversation_id, user_id)
    references public.conversation_members (conversation_id, user_id) on delete cascade
);

alter table public.message_hidden_for_users enable row level security;
revoke all on table public.message_hidden_for_users from anon, authenticated;
grant select, insert on public.message_hidden_for_users to authenticated;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='public.message_hidden_for_users'::regclass and polname='message_hidden_read_self') then
    create policy message_hidden_read_self on public.message_hidden_for_users for select to authenticated
      using (user_id=(select auth.uid()) and (select private.is_conversation_member(conversation_id)));
  end if;
  if not exists (select 1 from pg_catalog.pg_policy where polrelid='public.message_hidden_for_users'::regclass and polname='message_hidden_insert_self') then
    create policy message_hidden_insert_self on public.message_hidden_for_users for insert to authenticated
      with check (user_id=(select auth.uid()) and (select private.is_conversation_member(conversation_id)));
  end if;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='message_reactions') then
    alter publication supabase_realtime add table public.message_reactions;
  end if;
  if not exists (select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='conversation_pins') then
    alter publication supabase_realtime add table public.conversation_pins;
  end if;
  if not exists (select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='message_hidden_for_users') then
    alter publication supabase_realtime add table public.message_hidden_for_users;
  end if;
  if not exists (select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='message_attachments') then
    alter publication supabase_realtime add table public.message_attachments;
  end if;
end;
$$;


-- Recalled attachments stay stored but become unreadable through the private bucket.
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid='public.message_attachments'::regclass
      and polname='message_attachments_hide_recalled'
  ) then
    create policy message_attachments_hide_recalled
      on public.message_attachments as restrictive
      for select to authenticated
      using (exists (
        select 1 from public.messages message
        where message.id = message_attachments.message_id
          and message.conversation_id = message_attachments.conversation_id
          and message.recalled_at is null
      ));
  end if;
end;
$$;

create or replace function private.can_access_chat_attachment_path(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    private.is_conversation_member(
      private.chat_attachment_path_conversation_id(object_name)
    )
    and not exists (
      select 1
      from public.message_attachments attachment
      join public.messages message
        on message.id = attachment.message_id
       and message.conversation_id = attachment.conversation_id
      where attachment.storage_path = object_name
        and message.recalled_at is not null
    ),
    false
  );
$$;

create or replace function private.cleanup_recalled_message_interactions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.recalled_at is null and new.recalled_at is not null then
    delete from public.message_reactions where message_id = new.id;
    delete from public.conversation_pins where message_id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function private.cleanup_recalled_message_interactions() from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.messages'::regclass and tgname='messages_cleanup_recalled_interactions') then
    create trigger messages_cleanup_recalled_interactions
      after update of recalled_at on public.messages
      for each row execute function private.cleanup_recalled_message_interactions();
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.messages'::regclass
      and conname='messages_forwarded_from_fk'
  ) then
    alter table public.messages
      add constraint messages_forwarded_from_fk
      foreign key (forwarded_from_message_id)
      references public.messages(id)
      on delete set null;
  end if;
end;
$$;

create or replace function private.validate_message_links()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.reply_to_message_id is not null and not exists (
    select 1 from public.messages original
    where original.id=new.reply_to_message_id
      and original.conversation_id=new.conversation_id
      and original.recalled_at is null
  ) then
    raise exception 'Reply target is unavailable' using errcode='22023';
  end if;
  if new.forwarded_from_message_id is not null and not exists (
    select 1 from public.messages original
    where original.id=new.forwarded_from_message_id
      and original.recalled_at is null
  ) then
    raise exception 'Forward source is unavailable' using errcode='22023';
  end if;
  return new;
end;
$$;

revoke all on function private.validate_message_links() from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.messages'::regclass and tgname='messages_validate_links') then
    create trigger messages_validate_links
      before insert or update of reply_to_message_id, forwarded_from_message_id
      on public.messages
      for each row execute function private.validate_message_links();
  end if;
end;
$$;

notify pgrst, 'reload schema';
