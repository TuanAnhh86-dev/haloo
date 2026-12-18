-- Per-user profile-detail visibility. The profile directory remains unchanged; private
-- profile fields are returned only through this authenticated, visibility-aware RPC.
alter table public.user_privacy_settings
  add column if not exists show_profile_details boolean not null default true;

grant update (show_profile_details)
  on public.user_privacy_settings to authenticated;

create or replace function public.get_profile_details(p_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  viewer_id uuid := (select auth.uid());
  can_view boolean;
  details public.user_private_profiles;
begin
  if viewer_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_profile_id is null then
    raise exception 'Profile ID is required' using errcode = '22023';
  end if;

  select (viewer_id = p_profile_id or coalesce(settings.show_profile_details, true))
    into can_view
  from public.profiles as profile
  left join public.user_privacy_settings as settings on settings.user_id = profile.id
  where profile.id = p_profile_id;

  if can_view is null then
    raise exception 'Profile not found' using errcode = '22023';
  end if;
  if not can_view then
    return pg_catalog.jsonb_build_object('is_private', true);
  end if;

  select * into details
  from public.user_private_profiles
  where user_id = p_profile_id;

  return pg_catalog.jsonb_build_object(
    'is_private', false,
    'bio', coalesce(details.bio, ''),
    'gender', coalesce(details.gender, ''),
    'birth_date', details.birth_date,
    'phone_number', coalesce(details.phone_number, ''),
    'cover_url', details.cover_url
  );
end;
$$;

revoke all on function public.get_profile_details(uuid) from public, anon;
grant execute on function public.get_profile_details(uuid) to authenticated;
notify pgrst, 'reload schema';
