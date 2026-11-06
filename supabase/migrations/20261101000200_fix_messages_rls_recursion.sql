-- Keep reply validation out of the messages UPDATE policy to avoid querying
-- public.messages recursively while its own RLS policy is being evaluated.
drop policy if exists messages_sender_set_reply_own on public.messages;

create policy messages_sender_set_reply_own
  on public.messages
  for update
  to authenticated
  using (
    sender_id = (select auth.uid())
    and recalled_at is null
    and (select private.is_conversation_member(conversation_id))
  )
  with check (
    sender_id = (select auth.uid())
    and recalled_at is null
    and (select private.is_conversation_member(conversation_id))
  );

-- Trigger validation still checks reply/forward targets, but must bypass
-- messages RLS because it reads the same table during writes.
create or replace function private.validate_message_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.reply_to_message_id is not null and not exists (
    select 1
    from public.messages original
    where original.id = new.reply_to_message_id
      and original.conversation_id = new.conversation_id
      and original.recalled_at is null
  ) then
    raise exception 'Reply target is unavailable' using errcode = '22023';
  end if;

  if new.forwarded_from_message_id is not null and not exists (
    select 1
    from public.messages original
    where original.id = new.forwarded_from_message_id
      and original.recalled_at is null
  ) then
    raise exception 'Forward source is unavailable' using errcode = '22023';
  end if;

  return new;
end;
$$;

revoke all on function private.validate_message_links()
  from public, anon, authenticated;

notify pgrst, 'reload schema';
