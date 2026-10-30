import type { UserProfile } from "@/types/chat";

export function ProfileAvatar({
  profile,
  className,
}: {
  profile: UserProfile;
  className: string;
}) {
  const initial = profile.display_name.trim().charAt(0).toLocaleUpperCase("vi") || "H";

  return (
    <span className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--avatar-fallback)] font-semibold text-white ${className}`}>
      {profile.avatar_url ? (
        // User avatars may come from Supabase Storage or another host; load them directly.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt=""
          className="absolute inset-0 size-full object-cover"
          loading="lazy"
          referrerPolicy="no-referrer"
          src={profile.avatar_url}
        />
      ) : (
        initial
      )}
    </span>
  );
}

