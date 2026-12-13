import type { UserProfile } from "@/types/chat";

export const PROFILE_UPDATED_EVENT = "haloo:profile-updated";

export type ProfileUpdate = Partial<Pick<UserProfile, "username" | "display_name" | "avatar_url" | "show_activity_status">>;

export function publishProfileUpdate(update: ProfileUpdate) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ProfileUpdate>(PROFILE_UPDATED_EVENT, { detail: update }));
}
