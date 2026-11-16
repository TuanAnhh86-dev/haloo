-- Allow authenticated users to send and receive real-time call signals on user-call:<userId> channels
drop policy if exists user_call_receive_signals on realtime.messages;
create policy user_call_receive_signals
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and (
      realtime.topic() = 'user-call:' || (select auth.uid())::text
    )
  );

drop policy if exists user_call_send_signals on realtime.messages;
create policy user_call_send_signals
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and realtime.topic() ~* '^user-call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );
