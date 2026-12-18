-- Let authenticated sessions of the same user notify each other after a password change.
-- The topic is bound to auth.uid(), so clients cannot subscribe to another user's topic.
drop policy if exists haloo_security_session_receive on realtime.messages;
create policy haloo_security_session_receive
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and realtime.messages.topic = 'security-session:' || (select auth.uid())::text
  );

drop policy if exists haloo_security_session_send on realtime.messages;
create policy haloo_security_session_send
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and realtime.messages.topic = 'security-session:' || (select auth.uid())::text
  );
