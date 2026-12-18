-- ============================================================================
-- Migration: Group Member Open Invites, Member Approval Workflow & System Notices
-- 1. conversations.require_member_approval (boolean default false)
-- 2. public.group_join_requests + RLS + Realtime publication
-- 3. RLS on public.conversation_members matching approval toggle
-- 4. RPCs: set_group_member_approval, add_group_members (updated),
--    review_group_join_request, leave_group_conversation (with system notice)
-- ============================================================================

-- 1. Column & Admin Helper
alter table public.conversations
  add column if not exists require_member_approval boolean not null default false;

create or replace function private.is_conversation_admin(target_conversation_id uuid)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.conversations as c
    where c.id = target_conversation_id
      and c.kind = 'group'
      and c.created_by = (select auth.uid())
  )
  or exists (
    select 1
    from public.conversation_members as cm
    where cm.conversation_id = target_conversation_id
      and cm.user_id = (select auth.uid())
      and cm.role = 'admin'
  );
$$;

revoke all on function private.is_conversation_admin(uuid) from public, anon, authenticated;

-- 2. Group Join Requests Table + RLS + Realtime
create table if not exists public.group_join_requests (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  target_user_id uuid not null references public.profiles(id) on delete cascade,
  invited_by uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending'
    constraint group_join_requests_status check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists group_join_requests_pending_uniq
  on public.group_join_requests (conversation_id, target_user_id)
  where status = 'pending';

create index if not exists group_join_requests_conv_status_idx
  on public.group_join_requests (conversation_id, status, created_at desc);

alter table public.group_join_requests enable row level security;

revoke all on public.group_join_requests from public, anon;
grant select, insert, update on public.group_join_requests to authenticated;

drop policy if exists group_join_requests_read on public.group_join_requests;
create policy group_join_requests_read
  on public.group_join_requests
  for select
  to authenticated
  using (
    (select private.is_conversation_admin(conversation_id))
    or invited_by = (select auth.uid())
  );

drop policy if exists group_join_requests_insert_member on public.group_join_requests;
create policy group_join_requests_insert_member
  on public.group_join_requests
  for insert
  to authenticated
  with check (
    invited_by = (select auth.uid())
    and status = 'pending'
    and target_user_id <> invited_by
    and (select private.is_conversation_member(conversation_id))
    and exists (
      select 1
      from public.conversations as c
      where c.id = conversation_id
        and c.kind = 'group'
        and c.dissolved_at is null
    )
    and not exists (
      select 1
      from public.conversation_members as cm
      where cm.conversation_id = group_join_requests.conversation_id
        and cm.user_id = group_join_requests.target_user_id
    )
    and not (select private.is_user_blocked_between(invited_by, target_user_id))
  );

drop policy if exists group_join_requests_update_admin on public.group_join_requests;
create policy group_join_requests_update_admin
  on public.group_join_requests
  for update
  to authenticated
  using ((select private.is_conversation_admin(conversation_id)))
  with check ((select private.is_conversation_admin(conversation_id)));

-- Allow direct group member inserts strictly following require_member_approval rules
grant insert (conversation_id, user_id, role) on public.conversation_members to authenticated;

drop policy if exists conversation_members_insert_by_group_rule on public.conversation_members;
create policy conversation_members_insert_by_group_rule
  on public.conversation_members
  for insert
  to authenticated
  with check (
    role = 'member'
    and exists (
      select 1
      from public.conversations as c
      where c.id = conversation_id
        and c.kind = 'group'
        and c.dissolved_at is null
        and (
          (select private.is_conversation_admin(c.id))
          or (
            c.require_member_approval = false
            and (select private.is_conversation_member(c.id))
          )
        )
    )
    and not (select private.is_user_blocked_between((select auth.uid()), user_id))
  );

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'group_join_requests'
  ) then
    alter publication supabase_realtime add table public.group_join_requests;
  end if;
exception
  when undefined_object or duplicate_object then
    null;
end $$;

-- 3. Toggle Require Member Approval (Admins / Creator only)
create or replace function public.set_group_member_approval(
  p_conversation_id uuid,
  p_require_approval boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_conv public.conversations;
  next_val boolean := coalesce(p_require_approval, false);
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_id is null then
    raise exception 'Conversation ID is required' using errcode = '22023';
  end if;

  select * into target_conv
  from public.conversations
  where id = p_conversation_id
  for update;

  if not found or target_conv.kind <> 'group' then
    raise exception 'Group conversation not found' using errcode = '22023';
  end if;

  if target_conv.dissolved_at is not null then
    raise exception 'This group has been disbanded' using errcode = '42501';
  end if;

  if not (select private.is_conversation_admin(p_conversation_id)) then
    raise exception 'Only group admins can change member approval settings' using errcode = '42501';
  end if;

  update public.conversations
  set require_member_approval = next_val
  where id = p_conversation_id;

  return pg_catalog.jsonb_build_object(
    'conversation_id', p_conversation_id,
    'require_member_approval', next_val
  );
end;
$$;

revoke all on function public.set_group_member_approval(uuid, boolean) from public, anon;
grant execute on function public.set_group_member_approval(uuid, boolean) to authenticated;

-- 4. Add Group Members (Open to all members; honors require_member_approval)
create or replace function public.add_group_members(
  p_conversation_id uuid,
  p_user_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  target_conv public.conversations;
  is_actor_member boolean := false;
  is_actor_admin boolean := false;
  actor_name text;
  candidate_id uuid;
  candidate_name text;
  added_ids uuid[] := '{}'::uuid[];
  added_names text[] := '{}'::text[];
  requested_ids uuid[] := '{}'::uuid[];
  already_pending_ids uuid[] := '{}'::uuid[];
  had_blocked_candidate boolean := false;
  notice_message public.messages;
  summary_names text;
  inserted_request_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_conversation_id is null or p_user_ids is null or pg_catalog.cardinality(p_user_ids) = 0 then
    raise exception 'Please select at least one member' using errcode = '22023';
  end if;

  select * into target_conv
  from public.conversations
  where id = p_conversation_id
  for update;

  if not found or target_conv.kind <> 'group' then
    raise exception 'Group conversation not found' using errcode = '22023';
  end if;

  if target_conv.dissolved_at is not null then
    raise exception 'This group has been disbanded' using errcode = '42501';
  end if;

  select (select private.is_conversation_member(p_conversation_id)) into is_actor_member;
  if not is_actor_member then
    raise exception 'Not a member of this group' using errcode = '42501';
  end if;

  select (select private.is_conversation_admin(p_conversation_id)) into is_actor_admin;

  select coalesce(nullif(pg_catalog.btrim(display_name), ''), 'Thành viên')
    into actor_name
  from public.profiles
  where id = current_user_id;
  actor_name := coalesce(actor_name, 'Thành viên');

  -- Branch A: Approval is OFF OR actor is Admin/Creator -> Add immediately
  if not coalesce(target_conv.require_member_approval, false) or is_actor_admin then
    for candidate_id in
      select distinct id_val
      from pg_catalog.unnest(p_user_ids) as id_val
      where id_val is not null and id_val <> current_user_id
    loop
      select nullif(pg_catalog.btrim(p.display_name), '')
        into candidate_name
      from public.profiles as p
      where p.id = candidate_id;

      if candidate_name is null then
        continue;
      end if;

      if exists (
        select 1
        from public.conversation_members as existing
        where existing.conversation_id = p_conversation_id
          and existing.user_id = candidate_id
      ) then
        continue;
      end if;

      if private.is_user_blocked_between(current_user_id, candidate_id) then
        had_blocked_candidate := true;
        continue;
      end if;

      insert into public.conversation_members (conversation_id, user_id, role)
      values (p_conversation_id, candidate_id, 'member')
      on conflict (conversation_id, user_id) do nothing;

      if found then
        added_ids := array_append(added_ids, candidate_id);
        added_names := array_append(added_names, candidate_name);

        update public.group_join_requests
        set status = 'approved',
            reviewed_by = current_user_id,
            reviewed_at = pg_catalog.now()
        where conversation_id = p_conversation_id
          and target_user_id = candidate_id
          and status = 'pending';
      end if;
    end loop;

    if pg_catalog.coalesce(pg_catalog.cardinality(added_ids), 0) = 0 then
      if had_blocked_candidate then
        raise exception 'Cannot add a blocked user to the group' using errcode = '42501';
      end if;
      return pg_catalog.jsonb_build_object(
        'mode', 'added',
        'added_user_ids', '[]'::jsonb,
        'requested_user_ids', '[]'::jsonb,
        'already_pending_user_ids', '[]'::jsonb,
        'message', null
      );
    end if;

    if pg_catalog.cardinality(added_names) <= 3 then
      summary_names := pg_catalog.array_to_string(added_names, ', ');
    else
      summary_names := pg_catalog.concat(
        added_names[1],
        ', ',
        added_names[2],
        ' và ',
        (pg_catalog.cardinality(added_names) - 2)::text,
        ' người khác'
      );
    end if;

    insert into public.messages (
      conversation_id,
      sender_id,
      client_message_id,
      body
    )
    values (
      p_conversation_id,
      null,
      gen_random_uuid(),
      pg_catalog.concat(actor_name, ' đã thêm ', summary_names, ' vào nhóm')
    )
    returning * into notice_message;

    return pg_catalog.jsonb_build_object(
      'mode', 'added',
      'added_user_ids', pg_catalog.to_jsonb(added_ids),
      'requested_user_ids', '[]'::jsonb,
      'already_pending_user_ids', '[]'::jsonb,
      'message', pg_catalog.to_jsonb(notice_message)
    );
  end if;

  -- Branch B: Approval is ON AND actor is a regular member -> Create pending join requests
  for candidate_id in
    select distinct id_val
    from pg_catalog.unnest(p_user_ids) as id_val
    where id_val is not null and id_val <> current_user_id
  loop
    select nullif(pg_catalog.btrim(p.display_name), '')
      into candidate_name
    from public.profiles as p
    where p.id = candidate_id;

    if candidate_name is null then
      continue;
    end if;

    if exists (
      select 1
      from public.conversation_members as existing
      where existing.conversation_id = p_conversation_id
        and existing.user_id = candidate_id
    ) then
      continue;
    end if;

    if private.is_user_blocked_between(current_user_id, candidate_id) then
      had_blocked_candidate := true;
      continue;
    end if;

    if exists (
      select 1
      from public.group_join_requests as req
      where req.conversation_id = p_conversation_id
        and req.target_user_id = candidate_id
        and req.status = 'pending'
    ) then
      already_pending_ids := array_append(already_pending_ids, candidate_id);
      continue;
    end if;

    inserted_request_id := null;
    insert into public.group_join_requests (
      conversation_id,
      target_user_id,
      invited_by,
      status
    )
    values (
      p_conversation_id,
      candidate_id,
      current_user_id,
      'pending'
    )
    on conflict (conversation_id, target_user_id) where (status = 'pending') do nothing
    returning id into inserted_request_id;

    if inserted_request_id is not null then
      requested_ids := array_append(requested_ids, candidate_id);
    else
      already_pending_ids := array_append(already_pending_ids, candidate_id);
    end if;
  end loop;

  if pg_catalog.coalesce(pg_catalog.cardinality(requested_ids), 0) = 0
     and pg_catalog.coalesce(pg_catalog.cardinality(already_pending_ids), 0) = 0
     and had_blocked_candidate then
    raise exception 'Cannot add a blocked user to the group' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'mode', 'pending_approval',
    'added_user_ids', '[]'::jsonb,
    'requested_user_ids', pg_catalog.to_jsonb(requested_ids),
    'already_pending_user_ids', pg_catalog.to_jsonb(already_pending_ids),
    'message', null
  );
end;
$$;

revoke all on function public.add_group_members(uuid, uuid[]) from public, anon;
grant execute on function public.add_group_members(uuid, uuid[]) to authenticated;

-- 5. Review Pending Join Request (Admin / Creator approves or rejects)
create or replace function public.review_group_join_request(
  p_request_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  req public.group_join_requests;
  target_conv public.conversations;
  inviter_name text;
  target_name text;
  notice_message public.messages;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_request_id is null or p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid join request review decision' using errcode = '22023';
  end if;

  select * into req
  from public.group_join_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Join request not found' using errcode = '22023';
  end if;

  select * into target_conv
  from public.conversations
  where id = req.conversation_id
  for update;

  if not found or target_conv.kind <> 'group' then
    raise exception 'Group conversation not found' using errcode = '22023';
  end if;

  if target_conv.dissolved_at is not null then
    raise exception 'This group has been disbanded' using errcode = '42501';
  end if;

  if not (select private.is_conversation_admin(req.conversation_id)) then
    raise exception 'Only group admins can review join requests' using errcode = '42501';
  end if;

  if req.status <> 'pending' then
    return pg_catalog.jsonb_build_object(
      'status', req.status,
      'request_id', req.id,
      'conversation_id', req.conversation_id,
      'target_user_id', req.target_user_id,
      'message', null
    );
  end if;

  if p_decision = 'rejected' then
    update public.group_join_requests
    set status = 'rejected',
        reviewed_by = current_user_id,
        reviewed_at = pg_catalog.now()
    where id = p_request_id;

    return pg_catalog.jsonb_build_object(
      'status', 'rejected',
      'request_id', req.id,
      'conversation_id', req.conversation_id,
      'target_user_id', req.target_user_id,
      'message', null
    );
  end if;

  if private.is_user_blocked_between(current_user_id, req.target_user_id) then
    raise exception 'Cannot approve a blocked user into the group' using errcode = '42501';
  end if;

  select coalesce(nullif(pg_catalog.btrim(p.display_name), ''), 'Thành viên')
    into inviter_name
  from public.profiles as p
  where p.id = req.invited_by;
  inviter_name := coalesce(inviter_name, 'Thành viên');

  select coalesce(nullif(pg_catalog.btrim(p.display_name), ''), 'Thành viên')
    into target_name
  from public.profiles as p
  where p.id = req.target_user_id;
  target_name := coalesce(target_name, 'Thành viên');

  insert into public.conversation_members (conversation_id, user_id, role)
  values (req.conversation_id, req.target_user_id, 'member')
  on conflict (conversation_id, user_id) do nothing;

  if found then
    insert into public.messages (
      conversation_id,
      sender_id,
      client_message_id,
      body
    )
    values (
      req.conversation_id,
      null,
      gen_random_uuid(),
      pg_catalog.concat(inviter_name, ' đã thêm ', target_name, ' vào nhóm')
    )
    returning * into notice_message;
  end if;

  update public.group_join_requests
  set status = 'approved',
      reviewed_by = current_user_id,
      reviewed_at = pg_catalog.now()
  where id = p_request_id;

  return pg_catalog.jsonb_build_object(
    'status', 'approved',
    'request_id', req.id,
    'conversation_id', req.conversation_id,
    'target_user_id', req.target_user_id,
    'message', case when notice_message.id is not null then pg_catalog.to_jsonb(notice_message) else null end
  );
end;
$$;

revoke all on function public.review_group_join_request(uuid, text) from public, anon;
grant execute on function public.review_group_join_request(uuid, text) to authenticated;

-- 6. Leave Group Conversation (insert system notice BEFORE removing member for RLS safety)
create or replace function public.leave_group_conversation(
  p_conversation_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  member_role text;
  target_kind text;
  target_created_by uuid;
  target_dissolved_at timestamptz;
  actor_name text;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_conversation_id is null then
    raise exception 'Conversation ID is required' using errcode = '22023';
  end if;

  select cm.role
  into member_role
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id = current_user_id;

  if member_role is null then
    raise exception 'Not a member of this conversation' using errcode = '42501';
  end if;

  select c.kind, c.created_by, c.dissolved_at
  into target_kind, target_created_by, target_dissolved_at
  from public.conversations c
  where c.id = p_conversation_id
  for update;

  if not found or target_kind is distinct from 'group' then
    raise exception 'Only group conversations can be left' using errcode = '22023';
  end if;

  if target_created_by = current_user_id and target_dissolved_at is null then
    raise exception 'Group creator must dissolve the group instead of leaving' using errcode = '42501';
  end if;

  -- Record muted system notice BEFORE removing membership so RLS/realtime still delivers cleanly
  if target_dissolved_at is null then
    select coalesce(nullif(pg_catalog.btrim(p.display_name), ''), 'Thành viên')
      into actor_name
    from public.profiles as p
    where p.id = current_user_id;
    actor_name := coalesce(actor_name, 'Thành viên');

    insert into public.messages (
      conversation_id,
      sender_id,
      client_message_id,
      body
    )
    values (
      p_conversation_id,
      null,
      gen_random_uuid(),
      pg_catalog.concat(actor_name, ' đã rời khỏi nhóm')
    );
  end if;

  delete from public.conversation_members
  where conversation_id = p_conversation_id
    and user_id = current_user_id;

  if target_dissolved_at is not null and not exists (
    select 1
    from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
  ) then
    delete from public.conversations
    where id = p_conversation_id;
  end if;
end;
$$;

revoke all on function public.leave_group_conversation(uuid) from public, anon;
grant execute on function public.leave_group_conversation(uuid) to authenticated;
