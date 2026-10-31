create table public.user_private_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  bio text not null default '',
  gender text not null default '',
  birth_date date,
  phone_number text not null default '',
  cover_url text,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint user_private_profiles_bio_length
    check (pg_catalog.char_length(bio) <= 280),
  constraint user_private_profiles_gender_allowed
    check (gender in ('', 'Nam', 'Nữ', 'Khác', 'Không muốn tiết lộ')),
  constraint user_private_profiles_phone_format
    check (phone_number = '' or phone_number ~ '^[+0-9() -]{7,24}$')
);

create trigger user_private_profiles_set_updated_at
before update on public.user_private_profiles
for each row execute function private.set_updated_at();

alter table public.user_private_profiles enable row level security;
revoke all on table public.user_private_profiles from anon, authenticated;
grant select, insert, update on table public.user_private_profiles to authenticated;

create policy user_private_profiles_read_self
  on public.user_private_profiles for select to authenticated
  using (user_id = (select auth.uid()));

create policy user_private_profiles_insert_self
  on public.user_private_profiles for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy user_private_profiles_update_self
  on public.user_private_profiles for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
