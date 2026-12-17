"use client";

import { useState } from "react";
import type { UserProfile } from "@/types/chat";

export function ProfileAvatar({
  profile,
  className,
}: {
  profile: UserProfile;
  className: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const initial = profile.display_name.trim().charAt(0).toLocaleUpperCase("vi") || "H";
  const canRenderImage = Boolean(profile.avatar_url && failedSrc !== profile.avatar_url);

  return (
    <span className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--avatar-fallback)] font-semibold text-white ${className}`}>
      {canRenderImage ? (
        // User avatars may come from Supabase Storage or another host; load them directly.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt=""
          className="absolute inset-0 size-full object-cover"
          loading="lazy"
          onError={() => setFailedSrc(profile.avatar_url ?? null)}
          referrerPolicy="no-referrer"
          src={profile.avatar_url ?? undefined}
        />
      ) : (
        initial
      )}
    </span>
  );
}

