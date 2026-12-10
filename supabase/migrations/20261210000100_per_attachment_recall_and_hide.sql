-- Support recalling or hiding individual attachments inside multi-attachment messages.

alter table public.message_attachments
  add column if not exists recalled_at timestamptz;

grant update (recalled_at) on public.message_attachments to authenticated;

drop policy if exists message_attachments_sender_recall_own on public.message_attachments;
create policy message_attachments_sender_recall_own
  on public.message_attachments
  for update
  to authenticated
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
        and (
          message.recalled_at is not null
          or attachment.recalled_at is not null
        )
    ),
    false
  );
$$;

create table if not exists public.attachment_hidden_for_users (
  conversation_id uuid not null,
  attachment_id uuid not null references public.message_attachments (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  hidden_at timestamptz not null default pg_catalog.now(),
  primary key (attachment_id, user_id),
  constraint attachment_hidden_member_fk
    foreign key (conversation_id, user_id)
    references public.conversation_members (conversation_id, user_id) on delete cascade
);

create index if not exists attachment_hidden_for_users_conv_user_idx
  on public.attachment_hidden_for_users (conversation_id, user_id);

alter table public.attachment_hidden_for_users enable row level security;
revoke all on table public.attachment_hidden_for_users from anon, authenticated;
grant select, insert on public.attachment_hidden_for_users to authenticated;

drop policy if exists attachment_hidden_read_self on public.attachment_hidden_for_users;
create policy attachment_hidden_read_self
  on public.attachment_hidden_for_users
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
  );

drop policy if exists attachment_hidden_insert_self on public.attachment_hidden_for_users;
create policy attachment_hidden_insert_self
  on public.attachment_hidden_for_users
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
    and exists (
      select 1
      from public.message_attachments attachment
      where attachment.id = attachment_hidden_for_users.attachment_id
        and attachment.conversation_id = attachment_hidden_for_users.conversation_id
    )
  );

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'attachment_hidden_for_users'
  ) then
    alter publication supabase_realtime add table public.attachment_hidden_for_users;
  end if;
end;
$$;

notify pgrst, 'reload schema';
