-- Migration: Web Push subscriptions, Dual-Channel call_sessions table (with SDP & Realtime),
-- and secure RPCs for targeted push dispatch and background call response.

-- 1. Push Subscriptions table (per-user multi-device Web Push endpoints)
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references public.profiles (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint push_subscriptions_user_endpoint_unique unique (user_id, endpoint)
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

drop trigger if exists push_subscriptions_set_updated_at on public.push_subscriptions;
create trigger push_subscriptions_set_updated_at
before update on public.push_subscriptions
for each row execute function private.set_updated_at();

alter table public.push_subscriptions enable row level security;
revoke all on table public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on table public.push_subscriptions to authenticated;

drop policy if exists push_subscriptions_select_self on public.push_subscriptions;
create policy push_subscriptions_select_self
  on public.push_subscriptions
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists push_subscriptions_insert_self on public.push_subscriptions;
create policy push_subscriptions_insert_self
  on public.push_subscriptions
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists push_subscriptions_update_self on public.push_subscriptions;
create policy push_subscriptions_update_self
  on public.push_subscriptions
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists push_subscriptions_delete_self on public.push_subscriptions;
create policy push_subscriptions_delete_self
  on public.push_subscriptions
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.upsert_my_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if coalesce(pg_catalog.btrim(p_endpoint), '') = ''
     or coalesce(pg_catalog.btrim(p_p256dh), '') = ''
     or coalesce(pg_catalog.btrim(p_auth), '') = '' then
    raise exception 'Invalid push subscription' using errcode = '22023';
  end if;

  -- Remove stale binding if another account previously used the same browser endpoint.
  delete from public.push_subscriptions
  where endpoint = p_endpoint
    and user_id <> current_user_id;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (current_user_id, p_endpoint, p_p256dh, p_auth, p_user_agent)
  on conflict (user_id, endpoint) do update
  set p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_agent = excluded.user_agent,
      updated_at = pg_catalog.now();
end;
$$;

revoke all on function public.upsert_my_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.upsert_my_push_subscription(text, text, text, text) to authenticated;

create or replace function public.get_push_targets_for_conversation(
  p_conversation_id uuid,
  p_is_call boolean default false,
  p_target_user_id uuid default null
)
returns table (
  recipient_user_id uuid,
  endpoint text,
  p256dh text,
  auth text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  sender_id uuid := (select auth.uid());
begin
  if sender_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_id is null or not private.is_conversation_member(p_conversation_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  return query
  select
    ps.user_id as recipient_user_id,
    ps.endpoint,
    ps.p256dh,
    ps.auth
  from public.conversation_members as cm
  join public.push_subscriptions as ps
    on ps.user_id = cm.user_id
  left join public.user_privacy_settings as ups
    on ups.user_id = cm.user_id
  left join public.conversation_preferences as cp
    on cp.conversation_id = cm.conversation_id
   and cp.user_id = cm.user_id
  where cm.conversation_id = p_conversation_id
    and cm.user_id <> sender_id
    and (p_target_user_id is null or cm.user_id = p_target_user_id)
    and not private.is_user_blocked_between(sender_id, cm.user_id)
    and (
      p_is_call
      or (
        (cm.muted_until is null or cm.muted_until <= pg_catalog.now())
        and coalesce(cp.muted, false) = false
      )
    )
    and (
      not p_is_call
      or private.user_allows_calls(cm.user_id)
    )
    and coalesce(ups.browser_notifications_enabled, true);
end;
$$;

revoke all on function public.get_push_targets_for_conversation(uuid, boolean, uuid) from public, anon;
grant execute on function public.get_push_targets_for_conversation(uuid, boolean, uuid) to authenticated;

create or replace function public.prune_expired_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or coalesce(p_endpoint, '') = '' then
    return;
  end if;

  delete from public.push_subscriptions
  where endpoint = p_endpoint;
end;
$$;

revoke all on function public.prune_expired_push_subscription(text) from public, anon;
grant execute on function public.prune_expired_push_subscription(text) to authenticated;

-- 2. Call Sessions table (Dual-Channel signaling + instant SDP delivery & wakeup recovery)
create table if not exists public.call_sessions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null
    references public.conversations (id) on delete cascade,
  caller_id uuid not null
    references public.profiles (id) on delete cascade,
  callee_id uuid
    references public.profiles (id) on delete cascade,
  call_type text not null
    check (call_type in ('audio', 'video')),
  status text not null default 'ringing'
    check (status in ('ringing', 'accepted', 'declined', 'missed', 'ended')),
  offer_sdp text,
  answer_sdp text,
  created_at timestamptz not null default pg_catalog.now(),
  ended_at timestamptz
);

create index if not exists call_sessions_callee_ringing_idx
  on public.call_sessions (callee_id, status, created_at desc);

create index if not exists call_sessions_conversation_idx
  on public.call_sessions (conversation_id, created_at desc);

create index if not exists call_sessions_caller_idx
  on public.call_sessions (caller_id, created_at desc);

alter table public.call_sessions enable row level security;
revoke all on table public.call_sessions from anon, authenticated;
grant select, insert on table public.call_sessions to authenticated;
grant update (status, offer_sdp, answer_sdp, ended_at)
  on table public.call_sessions to authenticated;

drop policy if exists call_sessions_select_participants on public.call_sessions;
create policy call_sessions_select_participants
  on public.call_sessions
  for select
  to authenticated
  using (
    caller_id = (select auth.uid())
    or callee_id = (select auth.uid())
    or (
      callee_id is null
      and private.is_conversation_member(conversation_id)
    )
  );

drop policy if exists call_sessions_insert_caller on public.call_sessions;
create policy call_sessions_insert_caller
  on public.call_sessions
  for insert
  to authenticated
  with check (
    caller_id = (select auth.uid())
    and private.is_conversation_member(conversation_id)
    and public.can_start_conversation_call(conversation_id)
    and exists (
      select 1
      from public.conversations as c
      where c.id = call_sessions.conversation_id
        and c.dissolved_at is null
        and (
          (c.kind = 'group' and call_sessions.callee_id is null)
          or (
            c.kind = 'direct'
            and call_sessions.callee_id = case
              when call_sessions.caller_id = c.direct_user_low then c.direct_user_high
              else c.direct_user_low
            end
          )
        )
    )
    and (
      callee_id is null
      or (
        callee_id <> caller_id
        and not private.is_user_blocked_between(caller_id, callee_id)
      )
    )
  );

drop policy if exists call_sessions_update_participants on public.call_sessions;
create policy call_sessions_update_participants
  on public.call_sessions
  for update
  to authenticated
  using (
    caller_id = (select auth.uid())
    or callee_id = (select auth.uid())
    or (
      callee_id is null
      and private.is_conversation_member(conversation_id)
    )
  )
  with check (
    caller_id = (select auth.uid())
    or callee_id = (select auth.uid())
    or (
      callee_id is null
      and private.is_conversation_member(conversation_id)
    )
  );

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'call_sessions'
  ) then
    alter publication supabase_realtime add table public.call_sessions;
  end if;
end;
$$;

notify pgrst, 'reload schema';
