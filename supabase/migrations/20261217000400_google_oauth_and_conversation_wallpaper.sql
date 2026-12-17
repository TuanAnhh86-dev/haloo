/* -- 1. Hydrate Google OAuth full_name / name and avatar_url / picture in profile trigger.
-- 2. Add per-conversation background wallpaper column `wallpaper_path` to conversation_preferences.

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  raw_name text;
  new_display_name text;
  new_username text;
  raw_avatar text;
  new_avatar_url text;
begin
  raw_name := coalesce(
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'name'), ''),
    nullif(pg_catalog.btrim(pg_catalog.split_part(coalesce(new.email, ''), '@', 1)), '')
  );

  if raw_name is not null then
    raw_name := pg_catalog.btrim(pg_catalog.regexp_replace(raw_name, '\s+', ' ', 'g'));
    if pg_catalog.char_length(raw_name) > 40 then
      raw_name := pg_catalog.btrim(pg_catalog.left(raw_name, 40));
    end if;
  end if;

  if raw_name is null or pg_catalog.char_length(raw_name) < 2 then
    new_display_name := 'Người dùng';
  else
    new_display_name := raw_name;
  end if;

  new_username := nullif(
    pg_catalog.lower(pg_catalog.btrim(new.raw_user_meta_data ->> 'username')),
    ''
  );

  if new_username !~ '^[a-z0-9_]{3,24}$' then
    new_username := null;
  end if;

  raw_avatar := coalesce(
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'avatar_url'), ''),
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'picture'), '')
  );

  if raw_avatar is not null and raw_avatar ~* '^https?://' then
    new_avatar_url := pg_catalog.left(raw_avatar, 1024);
  else
    new_avatar_url := null;
  end if;

  begin
    insert into public.profiles (id, username, display_name, avatar_url)
    values (new.id, new_username, new_display_name, new_avatar_url)
    on conflict (id) do nothing;

  exception
    when unique_violation then
      insert into public.profiles (id, display_name, avatar_url)
      values (new.id, new_display_name, new_avatar_url)
      on conflict (id) do nothing;
  end;

  return new;
end;
$$;

revoke all on function private.handle_new_auth_user() from public, anon, authenticated;

alter table public.conversation_preferences
  add column if not exists wallpaper_path text;

notify pgrst, 'reload schema';
 */