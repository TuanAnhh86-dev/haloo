import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import type { UserProfile } from "@/types/chat";

function AvatarTile({
  profile,
  className = "",
}: {
  profile: UserProfile;
  className?: string;
}) {
  const initial = profile.display_name.trim().charAt(0).toLocaleUpperCase("vi") || "H";

  return (
    <span
      className={`group-avatar-tile relative grid place-items-center overflow-hidden rounded-full bg-[var(--avatar-fallback)] font-semibold leading-none text-white ${className}`}
    >
      {profile.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt=""
          className="absolute inset-0 size-full object-cover"
          loading="lazy"
          referrerPolicy="no-referrer"
          src={profile.avatar_url}
        />
      ) : (
        <span className="text-[0.72em]">{initial}</span>
      )}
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

  const effectiveCount = Math.max(memberCount, members.length);
  const accessibleName = `${profile.display_name}, ${effectiveCount} thành viên`;

  if (effectiveCount === 2) {
    const pair = members.slice(0, 2);
    return (
      <span aria-label={accessibleName} className={`relative block shrink-0 ${className}`} role="img">
        <AvatarTile className="absolute right-0 top-0 size-[60%]" profile={pair[0]} />
        <AvatarTile className="absolute bottom-0 left-0 z-10 size-[60%]" profile={pair[1]} />
      </span>
    );
  }

  if (effectiveCount === 3 && members.length >= 3) {
    const trio = members.slice(0, 3);
    return (
      <span aria-label={accessibleName} className={`relative block shrink-0 ${className}`} role="img">
        <AvatarTile className="absolute left-1/2 top-[2%] z-10 size-[52%] -translate-x-1/2" profile={trio[0]} />
        <AvatarTile className="absolute bottom-[2%] left-0 size-[52%]" profile={trio[1]} />
        <AvatarTile className="absolute bottom-[2%] right-0 size-[52%]" profile={trio[2]} />
      </span>
    );
  }

  const showRemainder = effectiveCount >= 5;
  const displayedMembers = showRemainder ? members.slice(0, 3) : members.slice(0, 4);
  const remainingCount = effectiveCount - 3;

  return (
    <span
      aria-label={accessibleName}
      className={`relative grid shrink-0 grid-cols-2 grid-rows-2 gap-[2%] ${className}`}
      role="img"
    >
      {displayedMembers.map((member) => (
        <AvatarTile className="size-full" key={member.id} profile={member} />
      ))}
      {showRemainder ? (
        <span className="group-avatar-tile relative grid size-full place-items-center overflow-hidden rounded-full bg-black font-semibold leading-none tabular-nums text-white">
          <span className="text-[0.72em]">
            {remainingCount > 99 ? "99+" : remainingCount}
          </span>
        </span>
      ) : null}
    </span>
  );
}
