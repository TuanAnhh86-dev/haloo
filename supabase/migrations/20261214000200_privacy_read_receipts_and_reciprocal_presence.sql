-- Migration: Grant full user_privacy_settings permissions, support private local read cursors
-- (clearing unread dots locally when show_read_receipts = false without exposing read receipts),
-- add visible read marker RPC, and enforce reciprocal 2-way active status visibility & RLS.

-- 1. Ensure authenticated role has full SELECT, INSERT, UPDATE permissions on user_privacy_settings
--    alongside strict self-only RLS policies to eliminate 42501 permission errors.
grant select, insert, update on table public.user_privacy_settings to authenticated;

drop policy if exists user_privacy_settings_read_self on public.user_privacy_settings;
create policy user_privacy_settings_read_self
  on public.user_privacy_settings
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists user_privacy_settings_insert_self on public.user_privacy_settings;
create policy user_privacy_settings_insert_self
  on public.user_privacy_settings
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists user_privacy_settings_update_self on public.user_privacy_settings;
create policy user_privacy_settings_update_self
  on public.user_privacy_settings
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 2. Private per-user read cursors so users with show_read_receipts = false can still
--    clear unread badges locally (and preserve unread state across reloads) without updating
--    conversation_members.last_read_at or exposing any read signal to other members.
create table if not exists public.user_conversation_read_cursors (
  user_id uuid not null
    references public.profiles (id) on delete cascade,
  conversation_id uuid not null
    references public.conversations (id) on delete cascade,
  local_read_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, conversation_id)
);

create index if not exists user_conversation_read_cursors_conversation_idx
  on public.user_conversation_read_cursors (conversation_id);

drop trigger if exists user_conversation_read_cursors_set_updated_at
  on public.user_conversation_read_cursors;
create trigger user_conversation_read_cursors_set_updated_at
before update on public.user_conversation_read_cursors
for each row execute function private.set_updated_at();

alter table public.user_conversation_read_cursors enable row level security;
revoke all on table public.user_conversation_read_cursors from anon, authenticated;
grant select, insert, update, delete on table public.user_conversation_read_cursors to authenticated;

drop policy if exists user_conversation_read_cursors_read_self on public.user_conversation_read_cursors;
create policy user_conversation_read_cursors_read_self
  on public.user_conversation_read_cursors
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
  );

drop policy if exists user_conversation_read_cursors_insert_self on public.user_conversation_read_cursors;
create policy user_conversation_read_cursors_insert_self
  on public.user_conversation_read_cursors
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
  );

drop policy if exists user_conversation_read_cursors_update_self on public.user_conversation_read_cursors;
create policy user_conversation_read_cursors_update_self
  on public.user_conversation_read_cursors
  for update
  to authenticated
  using (
    user_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
  )
  with check (
    user_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
  );

drop policy if exists user_conversation_read_cursors_delete_self on public.user_conversation_read_cursors;
create policy user_conversation_read_cursors_delete_self
  on public.user_conversation_read_cursors
  for delete
  to authenticated
  using (
    user_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
  );

-- Allow setting last_read_at = null (e.g. when disabling read receipts) while continuing
-- to block non-null last_read_at updates whenever show_read_receipts = false.
create or replace function private.guard_read_receipt_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  allows_read_receipts boolean;
begin
  if new.last_read_at is not null
     and new.last_read_at is distinct from old.last_read_at
     and new.cleared_at is not distinct from old.cleared_at then
    select coalesce(settings.show_read_receipts, true)
      into allows_read_receipts
    from public.user_privacy_settings as settings
    where settings.user_id = old.user_id;

    if coalesce(allows_read_receipts, true) = false then
      if new.muted_until is not distinct from old.muted_until then
        raise exception 'Read receipts are disabled by user privacy settings'
          using errcode = '42501';
      end if;
      new.last_read_at := old.last_read_at;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_read_receipt_update() from public, anon, authenticated;

-- When a user disables show_read_receipts, preserve their unread watermark into
-- user_conversation_read_cursors and clear last_read_at on conversation_members
-- so peers immediately stop seeing their read avatar via Realtime.
insert into public.user_conversation_read_cursors (user_id, conversation_id, local_read_at)
select
  cm.user_id,
  cm.conversation_id,
  cm.last_read_at
from public.conversation_members as cm
join public.user_privacy_settings as ups
  on ups.user_id = cm.user_id
where ups.show_read_receipts = false
  and cm.last_read_at is not null
on conflict (user_id, conversation_id) do update
set local_read_at = greatest(
  public.user_conversation_read_cursors.local_read_at,
  excluded.local_read_at
);

update public.conversation_members as cm
set last_read_at = null
from public.user_privacy_settings as ups
where ups.user_id = cm.user_id
  and ups.show_read_receipts = false
  and cm.last_read_at is not null;

create or replace function private.sync_read_receipt_privacy_on_settings_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.show_read_receipts = false
     and (tg_op = 'INSERT' or old.show_read_receipts is distinct from false) then
    insert into public.user_conversation_read_cursors (user_id, conversation_id, local_read_at)
    select
      cm.user_id,
      cm.conversation_id,
      cm.last_read_at
    from public.conversation_members as cm
    where cm.user_id = new.user_id
      and cm.last_read_at is not null
    on conflict (user_id, conversation_id) do update
    set local_read_at = greatest(
      public.user_conversation_read_cursors.local_read_at,
      excluded.local_read_at
    );

    update public.conversation_members
    set last_read_at = null
    where user_id = new.user_id
      and last_read_at is not null;
  end if;
  return new;
end;
$$;

revoke all on function private.sync_read_receipt_privacy_on_settings_change() from public, anon, authenticated;

drop trigger if exists user_privacy_settings_sync_read_receipts on public.user_privacy_settings;
create trigger user_privacy_settings_sync_read_receipts
after insert or update of show_read_receipts on public.user_privacy_settings
for each row execute function private.sync_read_receipt_privacy_on_settings_change();

-- Update unread count RPC to respect private local_read_at as well as last_read_at and cleared_at.
create or replace function public.get_unread_message_counts(p_conversation_ids uuid[])
returns table (
  conversation_id uuid,
  unread_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_ids is null or pg_catalog.cardinality(p_conversation_ids) = 0 then
    return;
  end if;

  return query
  select
    cm.conversation_id,
    pg_catalog.count(m.id)::bigint as unread_count
  from public.conversation_members as cm
  left join public.user_conversation_read_cursors as cur
    on cur.conversation_id = cm.conversation_id
   and cur.user_id = cm.user_id
  left join public.messages as m
    on m.conversation_id = cm.conversation_id
   and m.sender_id <> current_user_id
   and m.created_at > greatest(
     coalesce(cm.last_read_at, '-infinity'::timestamptz),
     coalesce(cur.local_read_at, '-infinity'::timestamptz),
     coalesce(cm.cleared_at, '-infinity'::timestamptz)
   )
  where cm.user_id = current_user_id
    and cm.conversation_id = any(p_conversation_ids)
  group by cm.conversation_id;
end;
$$;

revoke all on function public.get_unread_message_counts(uuid[]) from public, anon;
grant execute on function public.get_unread_message_counts(uuid[]) to authenticated;

create or replace function private.user_shows_read_receipts(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select settings.show_read_receipts
    from public.user_privacy_settings as settings
    where settings.user_id = target_user_id
  ), true);
$$;

revoke all on function private.user_shows_read_receipts(uuid) from public, anon;
grant execute on function private.user_shows_read_receipts(uuid) to authenticated;

-- RPC returning visible read markers for other conversation members who allow read receipts.
create or replace function public.get_visible_read_markers(p_conversation_id uuid)
returns table (
  user_id uuid,
  last_read_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_id is null or not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  return query
  select
    cm.user_id,
    cm.last_read_at
  from public.conversation_members as cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id <> current_user_id
    and cm.last_read_at is not null
    and private.user_shows_read_receipts(cm.user_id);
end;
$$;

revoke all on function public.get_visible_read_markers(uuid) from public, anon;
grant execute on function public.get_visible_read_markers(uuid) to authenticated;

-- 3. Reciprocal 2-Way Active Status (only visible when BOTH viewer and subject allow it).
create or replace function private.user_shows_activity_status(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select profile.show_activity_status
    from public.profiles as profile
    where profile.id = target_user_id
  ), true);
$$;

revoke all on function private.user_shows_activity_status(uuid) from public, anon;
grant execute on function private.user_shows_activity_status(uuid) to authenticated;

drop policy if exists user_presence_read_self_and_visible_conversation_members on public.user_presence;
create policy user_presence_read_self_and_visible_conversation_members
  on public.user_presence
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (
      private.user_shows_activity_status((select auth.uid()))
      and private.user_shows_activity_status(user_presence.user_id)
      and exists (
        select 1
        from public.conversation_members as viewer
        join public.conversation_members as subject
          on subject.conversation_id = viewer.conversation_id
        where viewer.user_id = (select auth.uid())
          and subject.user_id = user_presence.user_id
      )
    )
  );

drop policy if exists haloo_presence_listen on realtime.messages;
create policy haloo_presence_listen
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.topic() like 'haloo:presence:%'
    and realtime.messages.extension = 'presence'
    and (
      realtime.topic() = 'haloo:presence:' || (select auth.uid())::text
      or (
        private.user_shows_activity_status((select auth.uid()))
        and exists (
          select 1
          from public.profiles as subject_profile
          where subject_profile.id::text = pg_catalog.substr(realtime.topic(), 16)
            and subject_profile.show_activity_status
        )
        and exists (
          select 1
          from public.conversation_members as viewer
          join public.conversation_members as subject
            on subject.conversation_id = viewer.conversation_id
          where viewer.user_id = (select auth.uid())
            and subject.user_id::text = pg_catalog.substr(realtime.topic(), 16)
        )
      )
    )
  );

-- Stop storing active heartbeat sessions when a user has show_activity_status = false.
create or replace function public.heartbeat_presence(
  p_session_id uuid,
  p_is_visible boolean,
  p_is_active boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  server_now timestamptz := pg_catalog.clock_timestamp();
  shows_activity boolean;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_session_id is null or p_is_visible is null or p_is_active is null then
    raise exception 'Invalid presence heartbeat' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.user_sessions as session
    where session.id = p_session_id
      and session.user_id <> current_user_id
  ) then
    raise exception 'Presence session belongs to another user' using errcode = '42501';
  end if;

  select coalesce(profile.show_activity_status, true)
    into shows_activity
  from public.profiles as profile
  where profile.id = current_user_id;

  if coalesce(shows_activity, true) = false then
    delete from public.user_sessions
    where user_id = current_user_id;
    return;
  end if;

  insert into public.user_sessions (id, user_id, last_heartbeat, is_visible)
  values (p_session_id, current_user_id, server_now, p_is_visible)
  on conflict (id) do update
  set last_heartbeat = excluded.last_heartbeat,
      is_visible = excluded.is_visible
  where user_sessions.user_id = current_user_id
    and (
      user_sessions.last_heartbeat < server_now - interval '50 seconds'
      or user_sessions.is_visible is distinct from excluded.is_visible
    );

  delete from public.user_sessions as session
  where session.user_id = current_user_id
    and session.id <> p_session_id
    and session.last_heartbeat < server_now - interval '90 seconds';

  insert into public.user_presence (user_id, last_seen, updated_at)
  select current_user_id, server_now, server_now
  where p_is_active
  on conflict (user_id) do update
  set last_seen = excluded.last_seen,
      updated_at = excluded.updated_at
  where p_is_active
    and user_presence.last_seen < server_now - interval '3 minutes';
end;
$$;

revoke all on function public.heartbeat_presence(uuid, boolean, boolean) from public, anon;
grant execute on function public.heartbeat_presence(uuid, boolean, boolean) to authenticated;

create or replace function private.clear_presence_sessions_when_hidden()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.show_activity_status = false
     and old.show_activity_status is distinct from false then
    delete from public.user_sessions
    where user_id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function private.clear_presence_sessions_when_hidden() from public, anon;

drop trigger if exists profiles_clear_presence_when_hidden on public.profiles;
create trigger profiles_clear_presence_when_hidden
after update of show_activity_status on public.profiles
for each row execute function private.clear_presence_sessions_when_hidden();

notify pgrst, 'reload schema';
