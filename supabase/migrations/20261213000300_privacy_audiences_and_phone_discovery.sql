  do $$
  begin
    if not exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'user_privacy_settings'
        and column_name = 'discoverable_by_phone'
    ) then
      alter table public.user_privacy_settings
        add column discoverable_by_phone boolean not null default true;
      update public.user_privacy_settings
      set discoverable_by_phone = discoverable;
    end if;
  end;
  $$;

  alter table public.user_privacy_settings
    drop constraint if exists user_privacy_settings_message_policy;
  alter table public.user_privacy_settings
    drop constraint if exists user_privacy_settings_call_policy;

  update public.user_privacy_settings
  set direct_message_policy = case
        when direct_message_policy = 'known' then 'friends'
        else direct_message_policy
      end,
      call_policy = case
        when call_policy = 'nobody' then 'friends'
        else call_policy
      end;

  alter table public.user_privacy_settings
    add constraint user_privacy_settings_message_policy
      check (direct_message_policy in ('everyone', 'friends')),
    add constraint user_privacy_settings_call_policy
      check (call_policy in ('everyone', 'friends', 'known'));

  grant update (discoverable_by_phone)
    on public.user_privacy_settings to authenticated;

  create or replace function private.users_have_exchanged_direct_messages(user_a uuid, user_b uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $$
    select user_a is not null
      and user_b is not null
      and user_a <> user_b
      and exists (
        select 1
        from public.conversations as conversation
        where conversation.kind = 'direct'
          and exists (
            select 1 from public.conversation_members as member
            where member.conversation_id = conversation.id and member.user_id = user_a
          )
          and exists (
            select 1 from public.conversation_members as member
            where member.conversation_id = conversation.id and member.user_id = user_b
          )
          and exists (
            select 1 from public.messages as message
            where message.conversation_id = conversation.id
              and message.sender_id = user_a
          )
          and exists (
            select 1 from public.messages as message
            where message.conversation_id = conversation.id
              and message.sender_id = user_b
          )
      );
  $$;

  revoke all on function private.users_have_exchanged_direct_messages(uuid, uuid)
    from public, anon, authenticated;

  create or replace function private.user_has_contacted(target_user_id uuid, other_user_id uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $$
    select target_user_id is not null
      and other_user_id is not null
      and exists (
        select 1
        from public.conversations as conversation
        join public.messages as message on message.conversation_id = conversation.id
        where conversation.kind = 'direct'
          and exists (
            select 1 from public.conversation_members as member
            where member.conversation_id = conversation.id and member.user_id = target_user_id
          )
          and exists (
            select 1 from public.conversation_members as member
            where member.conversation_id = conversation.id and member.user_id = other_user_id
          )
          and message.sender_id = target_user_id
      );
  $$;

  revoke all on function private.user_has_contacted(uuid, uuid)
    from public, anon, authenticated;

  create or replace function private.user_allows_messages(target_user_id uuid, sender_user_id uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $$
    select case coalesce((
      select settings.direct_message_policy
      from public.user_privacy_settings as settings
      where settings.user_id = target_user_id
    ), 'everyone')
      when 'everyone' then true
      when 'friends' then private.users_have_exchanged_direct_messages(target_user_id, sender_user_id)
      else false
    end;
  $$;

  revoke all on function private.user_allows_messages(uuid, uuid)
    from public, anon, authenticated;

  create or replace function private.user_allows_calls(target_user_id uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $$
    select case coalesce((
      select settings.call_policy
      from public.user_privacy_settings as settings
      where settings.user_id = target_user_id
    ), 'everyone')
      when 'everyone' then true
      when 'friends' then private.users_have_exchanged_direct_messages(target_user_id, (select auth.uid()))
      when 'known' then private.user_has_contacted(target_user_id, (select auth.uid()))
        or private.users_have_exchanged_direct_messages(target_user_id, (select auth.uid()))
      else false
    end;
  $$;

  revoke all on function private.user_allows_calls(uuid) from public, anon;
  grant execute on function private.user_allows_calls(uuid) to authenticated;

  create or replace function private.is_user_phone_discoverable(target_user_id uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $$
    select coalesce((
      select settings.discoverable_by_phone
      from public.user_privacy_settings as settings
      where settings.user_id = target_user_id
    ), true);
  $$;

  revoke all on function private.is_user_phone_discoverable(uuid) from public, anon;
  grant execute on function private.is_user_phone_discoverable(uuid) to authenticated;

  create or replace function private.enforce_direct_conversation_audience()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $$
  declare
    sender_user_id uuid := coalesce(new.created_by, (select auth.uid()));
    recipient_user_id uuid;
  begin
    if new.kind <> 'direct' or sender_user_id is null then
      return new;
    end if;

    if sender_user_id = new.direct_user_low then
      recipient_user_id := new.direct_user_high;
    elsif sender_user_id = new.direct_user_high then
      recipient_user_id := new.direct_user_low;
    else
      raise exception 'The conversation creator must be one of the direct participants'
        using errcode = '42501';
    end if;

    if not private.user_allows_messages(recipient_user_id, sender_user_id) then
      raise exception 'This user only accepts messages from friends'
        using errcode = '42501';
    end if;
    return new;
  end;
  $$;

  revoke all on function private.enforce_direct_conversation_audience() from public, anon, authenticated;
  drop trigger if exists conversations_enforce_direct_audience on public.conversations;
  create trigger conversations_enforce_direct_audience
  before insert on public.conversations
  for each row execute function private.enforce_direct_conversation_audience();

  create or replace function private.enforce_direct_message_audience()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $$
  declare
    conversation public.conversations;
    recipient_user_id uuid;
  begin
    if new.sender_id is null then
      return new;
    end if;

    select * into conversation
    from public.conversations as row
    where row.id = new.conversation_id;

    if conversation.kind <> 'direct' then
      return new;
    end if;

    if conversation.direct_user_low is not null
      and conversation.direct_user_high is not null
      and new.sender_id = conversation.direct_user_low then
      recipient_user_id := conversation.direct_user_high;
    elsif conversation.direct_user_low is not null
      and conversation.direct_user_high is not null
      and new.sender_id = conversation.direct_user_high then
      recipient_user_id := conversation.direct_user_low;
    else
      select member.user_id into recipient_user_id
      from public.conversation_members as member
      where member.conversation_id = conversation.id
        and member.user_id <> new.sender_id
      order by member.joined_at
      limit 1;
    end if;

    if recipient_user_id is null then
      raise exception 'The message sender is not a direct conversation participant'
        using errcode = '42501';
    end if;

    if not private.user_allows_messages(recipient_user_id, new.sender_id) then
      raise exception 'This user only accepts messages from friends'
        using errcode = '42501';
    end if;
    return new;
  end;
  $$;

  revoke all on function private.enforce_direct_message_audience() from public, anon, authenticated;
  drop trigger if exists messages_enforce_direct_audience on public.messages;
  create trigger messages_enforce_direct_audience
  before insert on public.messages
  for each row execute function private.enforce_direct_message_audience();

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
      and not private.is_user_blocked_between((select auth.uid()), profile.id)
      and (
        (
          (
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
          and (
            profile.username ilike pg_catalog.btrim(search_term) || '%'
            or profile.display_name ilike pg_catalog.btrim(search_term) || '%'
            or exists (
              select 1 from auth.users as account
              where account.id = profile.id
                and account.email_confirmed_at is not null
                and pg_catalog.lower(account.email) = pg_catalog.lower(pg_catalog.btrim(search_term))
            )
          )
        )
        or (
          private.is_user_phone_discoverable(profile.id)
          and pg_catalog.regexp_replace(pg_catalog.btrim(search_term), '[^0-9]', '', 'g') <> ''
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

  notify pgrst, 'reload schema';
