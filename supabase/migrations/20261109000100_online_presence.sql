create table public.user_presence (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  last_seen timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create table public.user_sessions (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  last_heartbeat timestamptz not null default pg_catalog.now(),
  is_visible boolean not null default true,
  created_at timestamptz not null default pg_catalog.now()
);

create index user_sessions_user_heartbeat_idx
  on public.user_sessions (user_id, last_heartbeat desc);

create index user_sessions_heartbeat_idx
  on public.user_sessions (last_heartbeat);

alter table public.user_presence enable row level security;
alter table public.user_sessions enable row level security;

revoke all on table public.user_presence, public.user_sessions
  from public, anon, authenticated;
grant select on table public.user_presence to authenticated;

create policy user_presence_read_self_and_conversation_members
  on public.user_presence
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1
      from public.conversation_members as viewer
      join public.conversation_members as subject
        on subject.conversation_id = viewer.conversation_id
      where viewer.user_id = (select auth.uid())
        and subject.user_id = user_presence.user_id
    )
  );

create function public.heartbeat_presence(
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

create function public.end_presence_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  server_now timestamptz := pg_catalog.clock_timestamp();
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_session_id is null then
    raise exception 'Invalid presence session' using errcode = '22023';
  end if;

  delete from public.user_sessions
  where id = p_session_id
    and user_id = current_user_id;

  delete from public.user_sessions as session
  where session.user_id = current_user_id
    and session.last_heartbeat < server_now - interval '90 seconds';

  if not exists (
    select 1
    from public.user_sessions as session
    where session.user_id = current_user_id
      and session.last_heartbeat >= server_now - interval '90 seconds'
  ) then
    insert into public.user_presence (user_id, last_seen, updated_at)
    values (current_user_id, server_now, server_now)
    on conflict (user_id) do update
    set last_seen = excluded.last_seen,
        updated_at = excluded.updated_at;
  end if;
end;
$$;

create function private.cleanup_expired_presence_sessions()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  server_now timestamptz := pg_catalog.clock_timestamp();
begin
  with expired_users as (
    delete from public.user_sessions as session
    where session.last_heartbeat < server_now - interval '90 seconds'
    returning session.user_id
  ),
  users_with_expired_sessions as (
    select distinct expired.user_id
    from expired_users as expired
  )
  update public.user_presence as presence
  set last_seen = server_now,
      updated_at = server_now
  where exists (
    select 1
    from users_with_expired_sessions as expired
    where expired.user_id = presence.user_id
  )
  and not exists (
    select 1
    from public.user_sessions as active_session
    where active_session.user_id = presence.user_id
      and active_session.last_heartbeat >= server_now - interval '90 seconds'
  );
end;
$$;

revoke all on function public.heartbeat_presence(uuid, boolean, boolean)
  from public, anon;
revoke all on function public.end_presence_session(uuid)
  from public, anon;
revoke all on function private.cleanup_expired_presence_sessions()
  from public, anon, authenticated;
grant execute on function public.heartbeat_presence(uuid, boolean, boolean)
  to authenticated;
grant execute on function public.end_presence_session(uuid)
  to authenticated;

create extension if not exists pg_cron with schema pg_catalog;

do $$
declare
  existing_job_id bigint;
begin
  select jobid
  into existing_job_id
  from cron.job
  where jobname = 'haloo-cleanup-presence-sessions';

  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;

  perform cron.schedule(
    'haloo-cleanup-presence-sessions',
    '* * * * *',
    'select private.cleanup_expired_presence_sessions();'
  );
end;
$$;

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
      or exists (
        select 1
        from public.conversation_members as viewer
        join public.conversation_members as subject
          on subject.conversation_id = viewer.conversation_id
        where viewer.user_id = (select auth.uid())
          and subject.user_id::text = pg_catalog.substr(realtime.topic(), 16)
      )
    )
  );

drop policy if exists haloo_presence_track on realtime.messages;
create policy haloo_presence_track
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.topic() = 'haloo:presence:' || (select auth.uid())::text
    and realtime.messages.extension = 'presence'
  );

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_presence'
  ) then
    alter publication supabase_realtime add table public.user_presence;
  end if;
end;
$$;

notify pgrst, 'reload schema';
