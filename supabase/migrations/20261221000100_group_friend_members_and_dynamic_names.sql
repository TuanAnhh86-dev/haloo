-- Require existing accepted friendships for group creation and direct member additions.
-- Preserve explicitly entered group names; an empty name is intentionally NULL so clients
-- can render a member-aware name for the current viewer.

create or replace function public.create_group_conversation(
  group_name text,
  member_ids uuid[],
  group_avatar_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  new_conversation_id uuid;
  clean_name text := nullif(pg_catalog.btrim(group_name), '');
  candidate_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if member_ids is null or pg_catalog.cardinality(member_ids) = 0 then
    raise exception 'Please select at least one friend' using errcode = '22023';
  end if;

  foreach candidate_id in array member_ids loop
    if candidate_id is null or candidate_id = current_user_id
      or not private.are_friends(current_user_id, candidate_id) then
      raise exception 'Groups can only include your friends' using errcode = '42501';
    end if;
  end loop;

  insert into public.conversations (kind, created_by, title, avatar_url, last_message_at)
  values ('group', current_user_id, clean_name, group_avatar_url, pg_catalog.now())
  returning id into new_conversation_id;

  insert into public.conversation_members (conversation_id, user_id, role)
  values (new_conversation_id, current_user_id, 'admin')
  on conflict (conversation_id, user_id) do nothing;

  insert into public.conversation_members (conversation_id, user_id, role)
  select new_conversation_id, candidate_id, 'member'
  from (select distinct unnest(member_ids) as candidate_id) as selected
  where candidate_id <> current_user_id;

  return new_conversation_id;
end;
$$;

revoke all on function public.create_group_conversation(text, uuid[], text) from public, anon;
grant execute on function public.create_group_conversation(text, uuid[], text) to authenticated;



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
      if not private.are_friends(current_user_id, candidate_id) then
        raise exception 'Groups can only include your friends' using errcode = '42501';
      end if;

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

    if coalesce(pg_catalog.cardinality(added_ids), 0) = 0 then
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
      if not private.are_friends(current_user_id, candidate_id) then
        raise exception 'Groups can only include your friends' using errcode = '42501';
      end if;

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

  if coalesce(pg_catalog.cardinality(requested_ids), 0) = 0
     and coalesce(pg_catalog.cardinality(already_pending_ids), 0) = 0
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

-- Apply the friend-only rule to direct RLS paths as well as the RPCs above.
drop policy if exists group_join_requests_insert_member on public.group_join_requests;
create policy group_join_requests_insert_member
  on public.group_join_requests
  for insert
  to authenticated
  with check (
    invited_by = (select auth.uid())
    and status = 'pending'
    and target_user_id <> invited_by
    and private.are_friends(invited_by, target_user_id)
    and (select private.is_conversation_member(conversation_id))
    and exists (
      select 1 from public.conversations as c
      where c.id = conversation_id and c.kind = 'group' and c.dissolved_at is null
    )
    and not exists (
      select 1 from public.conversation_members as cm
      where cm.conversation_id = group_join_requests.conversation_id
        and cm.user_id = group_join_requests.target_user_id
    )
    and not (select private.is_user_blocked_between(invited_by, target_user_id))
  );

drop policy if exists conversation_members_insert_by_group_rule on public.conversation_members;
create policy conversation_members_insert_by_group_rule
  on public.conversation_members
  for insert
  to authenticated
  with check (
    role = 'member'
    and user_id <> (select auth.uid())
    and private.are_friends((select auth.uid()), user_id)
    and exists (
      select 1 from public.conversations as c
      where c.id = conversation_id and c.kind = 'group' and c.dissolved_at is null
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

notify pgrst, 'reload schema';
