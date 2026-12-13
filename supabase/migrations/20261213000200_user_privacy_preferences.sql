create table if not exists public.user_privacy_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  show_read_receipts boolean not null default true,
  direct_message_policy text not null default 'everyone',
  call_policy text not null default 'everyone',
  discoverable boolean not null default true,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint user_privacy_settings_message_policy
    check (direct_message_policy in ('everyone', 'known')),
  constraint user_privacy_settings_call_policy
    check (call_policy in ('everyone', 'nobody'))
);

drop trigger if exists user_privacy_settings_set_updated_at on public.user_privacy_settings;
create trigger user_privacy_settings_set_updated_at
before update on public.user_privacy_settings
for each row execute function private.set_updated_at();

alter table public.user_privacy_settings enable row level security;
revoke all on table public.user_privacy_settings from anon, authenticated;
grant select, insert on public.user_privacy_settings to authenticated;
grant update (show_read_receipts, direct_message_policy, call_policy, discoverable)
  on public.user_privacy_settings to authenticated;

drop policy if exists user_privacy_settings_read_self on public.user_privacy_settings;
create policy user_privacy_settings_read_self
  on public.user_privacy_settings for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists user_privacy_settings_insert_self on public.user_privacy_settings;
create policy user_privacy_settings_insert_self
  on public.user_privacy_settings for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists user_privacy_settings_update_self on public.user_privacy_settings;
create policy user_privacy_settings_update_self
  on public.user_privacy_settings for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function private.is_user_discoverable(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select settings.discoverable
    from public.user_privacy_settings as settings
    where settings.user_id = target_user_id
  ), true);
$$;

revoke all on function private.is_user_discoverable(uuid) from public, anon;
grant execute on function private.is_user_discoverable(uuid) to authenticated;

create or replace function private.user_allows_calls(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select settings.call_policy = 'everyone'
    from public.user_privacy_settings as settings
    where settings.user_id = target_user_id
  ), true);
$$;

revoke all on function private.user_allows_calls(uuid) from public, anon;
grant execute on function private.user_allows_calls(uuid) to authenticated;

drop policy if exists profiles_authenticated_directory_read on public.profiles;
create policy profiles_authenticated_directory_read
  on public.profiles
  for select
  to authenticated
  using (
    id = (select auth.uid())
    or (select private.is_user_discoverable(id))
    or exists (
      select 1
      from public.conversation_members as viewer
      join public.conversation_members as subject
        on subject.conversation_id = viewer.conversation_id
      where viewer.user_id = (select auth.uid())
        and subject.user_id = profiles.id
    )
    or exists (
      select 1 from public.blocked_users as blocked
      where blocked.blocker_id = (select auth.uid())
        and blocked.blocked_id = profiles.id
    )
  );

drop policy if exists conversation_members_update_own_read_marker on public.conversation_members;
create policy conversation_members_update_own_read_marker
  on public.conversation_members
  for update
  to authenticated
  using (
    user_id = (select auth.uid())
    and coalesce((
      select settings.show_read_receipts
      from public.user_privacy_settings as settings
      where settings.user_id = (select auth.uid())
    ), true)
  )
  with check (
    user_id = (select auth.uid())
    and coalesce((
      select settings.show_read_receipts
      from public.user_privacy_settings as settings
      where settings.user_id = (select auth.uid())
    ), true)
  );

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

  if not exists (select 1 from public.profiles where id = target_user_id) then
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
    if exists (
      select 1 from public.user_privacy_settings as settings
      where settings.user_id = target_user_id
        and settings.direct_message_policy = 'known'
    ) then
      raise exception 'This user only accepts messages from existing conversations'
        using errcode = '42501';
    end if;

    insert into public.conversations (
      kind, created_by, direct_user_low, direct_user_high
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

revoke all on function public.get_or_create_direct_conversation(uuid) from public, anon;
grant execute on function public.get_or_create_direct_conversation(uuid) to authenticated;

create or replace function public.can_start_conversation_call(target_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversations as conversation
    where conversation.id = target_conversation_id
      and conversation.dissolved_at is null
      and exists (
        select 1 from public.conversation_members as caller
        where caller.conversation_id = conversation.id
          and caller.user_id = (select auth.uid())
      )
      and not exists (
        select 1 from public.conversation_members as recipient
        where recipient.conversation_id = conversation.id
          and recipient.user_id <> (select auth.uid())
          and not private.user_allows_calls(recipient.user_id)
      )
      and (
        conversation.kind <> 'direct'
        or not private.is_user_blocked_between(
          conversation.direct_user_low,
          conversation.direct_user_high
        )
      )
  );
$$;

revoke all on function public.can_start_conversation_call(uuid) from public, anon;
grant execute on function public.can_start_conversation_call(uuid) to authenticated;

create or replace function public.search_people(search_term text)
returns table (
  id uuid,
  username text,
  display_name text,
  avatar_url text
)
language sql
stable
security definer
set search_path = ''
as $$
  select profile.id, profile.username, profile.display_name, profile.avatar_url
  from public.profiles as profile
  where (select auth.uid()) is not null
    and profile.id <> (select auth.uid())
    and (
      private.is_user_discoverable(profile.id)
      or exists (
        select 1
        from public.conversation_members as viewer
        join public.conversation_members as subject
          on subject.conversation_id = viewer.conversation_id
        where viewer.user_id = (select auth.uid())
          and subject.user_id = profile.id
      )
    )
    and not private.is_user_blocked_between((select auth.uid()), profile.id)
    and (
      profile.username ilike pg_catalog.btrim(search_term) || '%'
      or profile.display_name ilike pg_catalog.btrim(search_term) || '%'
      or exists (
        select 1 from auth.users as account
        where account.id = profile.id
          and account.email_confirmed_at is not null
          and pg_catalog.lower(account.email) = pg_catalog.lower(pg_catalog.btrim(search_term))
      )
      or (
        pg_catalog.regexp_replace(pg_catalog.btrim(search_term), '[^0-9]', '', 'g') <> ''
        and exists (
          select 1 from public.user_private_profiles as details
          where details.user_id = profile.id
            and pg_catalog.regexp_replace(coalesce(details.phone_number, ''), '[^0-9]', '', 'g')
              = pg_catalog.regexp_replace(pg_catalog.btrim(search_term), '[^0-9]', '', 'g')
        )
      )
    )
  order by
    case when profile.username ilike pg_catalog.btrim(search_term) || '%' then 0 else 1 end,
    profile.display_name
  limit 12;
$$;

revoke all on function public.search_people(text) from public, anon;
grant execute on function public.search_people(text) to authenticated;

drop policy if exists user_call_send_signals on realtime.messages;
create policy user_call_send_signals
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and case
      when realtime.topic() ~* '^user-call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.shares_conversation_with(
        pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
      )
      and (
        coalesce(
          realtime.messages.payload #>> '{payload,type}',
          realtime.messages.payload ->> 'type',
          ''
        ) <> 'invite'
        or private.user_allows_calls(pg_catalog.split_part(realtime.topic(), ':', 2)::uuid)
      )
      and not private.is_user_blocked_between(
        (select auth.uid()),
        pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
      )
      when realtime.topic() ~* '^chat-call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.shares_conversation_with(
        pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
      )
      and (
        coalesce(
          realtime.messages.payload #>> '{payload,type}',
          realtime.messages.payload ->> 'type',
          ''
        ) <> 'invite'
        or exists (
          select 1
          from public.conversations as conversation
          join public.conversation_members as recipient
            on recipient.conversation_id = conversation.id
           and recipient.user_id <> (select auth.uid())
          where conversation.id = pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
            and conversation.kind = 'direct'
            and recipient.user_id::text = coalesce(
              realtime.messages.payload #>> '{payload,to}',
              realtime.messages.payload ->> 'to',
              recipient.user_id::text
            )
            and private.user_allows_calls(recipient.user_id)
        )
        or exists (
          select 1
          from public.conversations as conversation
          where conversation.id = pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
            and conversation.kind = 'group'
            and not exists (
              select 1
              from public.conversation_members as recipient
              where recipient.conversation_id = conversation.id
                and recipient.user_id <> (select auth.uid())
                and not private.user_allows_calls(recipient.user_id)
            )
        )
      )
      else false
    end
  );

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_privacy_settings'
  ) then
    alter publication supabase_realtime add table public.user_privacy_settings;
  end if;
end;
$$;

notify pgrst, 'reload schema';
