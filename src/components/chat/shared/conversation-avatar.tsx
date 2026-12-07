import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import type { UserProfile } from "@/types/chat";

function AvatarTile({ profile }: { profile: UserProfile }) {
  const initial = profile.display_name.trim().charAt(0).toLocaleUpperCase("vi") || "H";

  return (
    <span className="relative grid min-h-0 min-w-0 place-items-center overflow-hidden bg-[var(--avatar-fallback)] text-[clamp(0.6rem,0.46em,1.25rem)] font-semibold text-white">
      {profile.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className="absolute inset-0 size-full object-cover" loading="lazy" referrerPolicy="no-referrer" src={profile.avatar_url} />
      ) : initial}
    </span>
  );
}

export function ConversationAvatar({
  profile,
  isGroup = false,
  members = [],
  memberCount = members.length,
  className,
}: {
  profile: UserProfile;
  isGroup?: boolean;
  members?: UserProfile[];
  memberCount?: number;
  className: string;
}) {
  if (!isGroup || profile.avatar_url || members.length < 2) {
    return <ProfileAvatar className={className} profile={profile} />;
  }

  const displayedMembers = members.slice(0, 3);
  const showCount = memberCount > 2;
  const accessibleName = `${profile.display_name}, ${memberCount} thành viên`;

  return (
    <span
      aria-label={accessibleName}
      className={`relative grid shrink-0 grid-cols-2 grid-rows-2 gap-px overflow-hidden rounded-full bg-[var(--surface-panel)] text-white ${className}`}
      role="img"
    >
      {displayedMembers.map((member) => (
        <AvatarTile key={member.id} profile={member} />
      ))}
      {showCount ? (
        <span className="grid min-h-0 min-w-0 place-items-center bg-black/65 text-[clamp(0.6rem,0.45em,1.1rem)] font-semibold tabular-nums text-white">
          {memberCount > 99 ? "99+" : memberCount}
        </span>
      ) : null}
    </span>
  );
}
