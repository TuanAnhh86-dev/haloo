drop policy if exists chat_call_members_receive_signals on realtime.messages;
create policy chat_call_members_receive_signals
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and case
      when realtime.topic() ~* '^chat-call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_conversation_member(
        pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
      )
      else false
    end
  );

drop policy if exists chat_call_members_send_signals on realtime.messages;
create policy chat_call_members_send_signals
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and case
      when realtime.topic() ~* '^chat-call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_conversation_member(
        pg_catalog.split_part(realtime.topic(), ':', 2)::uuid
      )
      else false
    end
  );
