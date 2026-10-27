-- Haloo chat foundation: profiles, conversations, memberships, messages, and RLS.
-- This migration intentionally keeps email in auth.users; it is not exposed in profiles.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text,
  display_name text not null,
  avatar_url text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint profiles_username_format check (
    username is null or username ~ '^[a-z0-9_]{3,24}$'
  ),
  constraint profiles_display_name_length check (
    pg_catalog.char_length(pg_catalog.btrim(display_name)) between 2 and 40
  )
);

create unique index profiles_username_lower_unique_idx
  on public.profiles (pg_catalog.lower(username))
  where username is not null;

create index profiles_display_name_prefix_idx
  on public.profiles (pg_catalog.lower(display_name) text_pattern_ops);

comment on table public.profiles is
  'Authenticated user directory. Email remains private in auth.users.';
comment on column public.profiles.username is
  'Optional unique handle; can be collected in the next account setup step.';

insert into public.profiles (id, display_name)
select
  auth_user.id,
  case
    when pg_catalog.char_length(
      pg_catalog.btrim(auth_user.raw_user_meta_data ->> 'display_name')
    ) between 2 and 40
      then pg_catalog.btrim(auth_user.raw_user_meta_data ->> 'display_name')
    else 'Người dùng'
  end
from auth.users as auth_user
on conflict (id) do nothing;

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'direct',
  created_by uuid references public.profiles (id) on delete set null,
  direct_user_low uuid references public.profiles (id) on delete set null,
  direct_user_high uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  last_message_at timestamptz,
  constraint conversations_kind check (kind in ('direct', 'group')),
  constraint conversations_direct_pair check (
    (kind = 'direct' and (
      direct_user_low is null
      or direct_user_high is null
      or direct_user_low < direct_user_high
    ))
    or (kind = 'group' and direct_user_low is null and direct_user_high is null)
  )
);

create unique index conversations_direct_pair_unique_idx
  on public.conversations (direct_user_low, direct_user_high)
  where kind = 'direct'
    and direct_user_low is not null
    and direct_user_high is not null;

create table public.conversation_members (
  conversation_id uuid not null
    references public.conversations (id) on delete cascade,
  user_id uuid not null
    references public.profiles (id) on delete cascade,
  role text not null default 'member',
  joined_at timestamptz not null default pg_catalog.now(),
  last_read_at timestamptz,
  primary key (conversation_id, user_id),
  constraint conversation_members_role check (role in ('member', 'admin'))
);

create index conversation_members_user_id_idx
  on public.conversation_members (user_id, conversation_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null
    references public.conversations (id) on delete cascade,
  sender_id uuid references public.profiles (id) on delete set null,
  body text not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint messages_body_length check (
    pg_catalog.char_length(pg_catalog.btrim(body)) between 1 and 10000
  )
);

create index messages_conversation_created_idx
  on public.messages (conversation_id, created_at desc, id desc);

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function private.set_updated_at();

create trigger conversations_set_updated_at
before update on public.conversations
for each row execute function private.set_updated_at();

create or replace function private.update_conversation_after_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
  set last_message_at = new.created_at,
      updated_at = new.created_at
  where id = new.conversation_id;

  return new;
end;
$$;

revoke all on function private.update_conversation_after_message()
  from public, anon, authenticated;

create trigger messages_update_conversation_activity
after insert on public.messages
for each row execute function private.update_conversation_after_message();

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_display_name text;
  new_username text;
begin
  new_display_name := nullif(
    pg_catalog.btrim(new.raw_user_meta_data ->> 'display_name'),
    ''
  );

  if new_display_name is null
    or pg_catalog.char_length(new_display_name) < 2
    or pg_catalog.char_length(new_display_name) > 40 then
    new_display_name := 'Người dùng';
  end if;

  new_username := nullif(
    pg_catalog.lower(pg_catalog.btrim(new.raw_user_meta_data ->> 'username')),
    ''
  );

  if new_username !~ '^[a-z0-9_]{3,24}$' then
    new_username := null;
  end if;

  begin
    insert into public.profiles (id, username, display_name)
    values (new.id, new_username, new_display_name)
    on conflict (id) do nothing;

  exception
    when unique_violation then
      -- A duplicate optional username should not prevent account creation.
      insert into public.profiles (id, display_name)
      values (new.id, new_display_name)
      on conflict (id) do nothing;
  end;

  return new;
end;
$$;

revoke all on function private.set_updated_at() from public, anon, authenticated;
revoke all on function private.handle_new_auth_user() from public, anon, authenticated;

create trigger haloo_create_profile_after_signup
after insert on auth.users
for each row execute function private.handle_new_auth_user();

create or replace function private.is_conversation_member(target_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversation_members as member
    where member.conversation_id = target_conversation_id
      and member.user_id = (select auth.uid())
  );
$$;

revoke all on function private.is_conversation_member(uuid) from public, anon;
grant execute on function private.is_conversation_member(uuid) to authenticated;

create or replace function public.get_or_create_direct_conversation(target_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  low_user_id uuid;
  high_user_id uuid;
  result_conversation_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if target_user_id is null or target_user_id = current_user_id then
    raise exception 'Choose another user' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.profiles where id = target_user_id
  ) then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  low_user_id := least(current_user_id, target_user_id);
  high_user_id := greatest(current_user_id, target_user_id);

  select conversation.id
    into result_conversation_id
  from public.conversations as conversation
  where conversation.kind = 'direct'
    and conversation.direct_user_low = low_user_id
    and conversation.direct_user_high = high_user_id;

  if result_conversation_id is null then
    insert into public.conversations (
      kind,
      created_by,
      direct_user_low,
      direct_user_high
    )
    values ('direct', current_user_id, low_user_id, high_user_id)
    on conflict (direct_user_low, direct_user_high)
      where kind = 'direct'
        and direct_user_low is not null
        and direct_user_high is not null
      do nothing
    returning id into result_conversation_id;

    if result_conversation_id is null then
      select conversation.id
        into result_conversation_id
      from public.conversations as conversation
      where conversation.kind = 'direct'
        and conversation.direct_user_low = low_user_id
        and conversation.direct_user_high = high_user_id;
    end if;
  end if;

  insert into public.conversation_members (conversation_id, user_id)
  values
    (result_conversation_id, low_user_id),
    (result_conversation_id, high_user_id)
  on conflict (conversation_id, user_id) do nothing;

  return result_conversation_id;
end;
$$;

revoke all on function public.get_or_create_direct_conversation(uuid)
  from public, anon;
grant execute on function public.get_or_create_direct_conversation(uuid)
  to authenticated;

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

revoke all on table
  public.profiles,
  public.conversations,
  public.conversation_members,
  public.messages
from anon, authenticated;

grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
grant update (username, display_name, avatar_url)
  on public.profiles to authenticated;
grant select on public.conversations to authenticated;
grant select on public.conversation_members to authenticated;
grant update (last_read_at)
  on public.conversation_members to authenticated;
grant select, insert on public.messages to authenticated;

create policy profiles_authenticated_directory_read
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) is not null);

create policy profiles_update_self
  on public.profiles
  for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy conversations_read_membership
  on public.conversations
  for select
  to authenticated
  using ((select private.is_conversation_member(id)));

create policy conversation_members_read_shared_conversation
  on public.conversation_members
  for select
  to authenticated
  using ((select private.is_conversation_member(conversation_id)));

create policy conversation_members_update_own_read_marker
  on public.conversation_members
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy messages_read_membership
  on public.messages
  for select
  to authenticated
  using ((select private.is_conversation_member(conversation_id)));

create policy messages_insert_as_member
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select private.is_conversation_member(conversation_id))
  );
