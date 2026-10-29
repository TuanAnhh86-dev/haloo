-- Give each client send a stable id so retries and Realtime/HTTP races resolve
-- to the same persisted message. Existing rows remain valid with NULL IDs.
alter table public.messages
  add column client_message_id uuid;

create unique index messages_conversation_sender_client_message_id_idx
  on public.messages (conversation_id, sender_id, client_message_id)
  where client_message_id is not null;

comment on column public.messages.client_message_id is
  'Client generated idempotency key for one logical send; nullable for legacy rows.';
