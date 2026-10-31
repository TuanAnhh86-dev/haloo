-- PostgREST upsert uses INSERT ... ON CONFLICT DO UPDATE and requires
-- table-level UPDATE privilege. RLS below continues to restrict the row to
-- the authenticated user's own reaction in a conversation they belong to.
alter table public.message_reactions enable row level security;

revoke all on table public.message_reactions from anon, authenticated;
grant select, insert, update, delete on table public.message_reactions to authenticated;

notify pgrst, 'reload schema';
