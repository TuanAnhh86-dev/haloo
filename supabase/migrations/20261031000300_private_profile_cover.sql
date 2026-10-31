-- Add the cover image URL for databases that already applied the original
-- private profile migration before this field was introduced.
alter table public.user_private_profiles
  add column if not exists cover_url text;

notify pgrst, 'reload schema';
