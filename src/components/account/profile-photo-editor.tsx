"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { createClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";

const AVATAR_BUCKET = "haloo-profile-avatars";
const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function ProfilePhotoEditor({ profile }: { profile: UserProfile }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [avatarUrl, setAvatarUrl] = useState(profile.avatar_url);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function uploadAvatar(file: File) {
    const extension = MIME_EXTENSIONS[file.type];
    if (!extension || file.size > 5 * 1024 * 1024) {
      setError("Chọn ảnh JPG, PNG hoặc WebP nhỏ hơn 5 MB.");
      return;
    }
    const client = createClient();
    if (!client) {
      setError("Chưa kết nối được Supabase.");
      return;
    }
    setIsUploading(true);
    setError(null);
    const path = `${profile.id}/${crypto.randomUUID()}.${extension}`;
    try {
      const { error: uploadError } = await client.storage
        .from(AVATAR_BUCKET)
        .upload(path, file, { cacheControl: "3600", contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = client.storage.from(AVATAR_BUCKET).getPublicUrl(path);
      const { error: profileError } = await client
        .from("profiles")
        .update({ avatar_url: publicUrl })
        .eq("id", profile.id);
      if (profileError) {
        await client.storage.from(AVATAR_BUCKET).remove([path]);
        throw profileError;
      }
      setAvatarUrl(publicUrl);
      router.refresh();
    } catch (caughtError) {
      setError(describeSupabaseError(caughtError));
    } finally {
      setIsUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="relative z-10 -mt-[4.8rem] shrink-0">
      <ProfileAvatar
        className="size-[8.2rem] border-4 border-[var(--surface-panel)] text-3xl shadow-sm"
        profile={{ ...profile, avatar_url: avatarUrl }}
      />
      <input
        accept="image/jpeg,image/png,image/webp"
        aria-label="Chọn ảnh đại diện"
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void uploadAvatar(file);
        }}
        ref={inputRef}
        type="file"
      />
      <button
        aria-label="Đổi ảnh đại diện"
        className="absolute bottom-1 right-1 grid size-11 place-items-center rounded-full border-2 border-[var(--surface-panel)] bg-[var(--surface-elevated)] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
        disabled={isUploading}
        onClick={() => inputRef.current?.click()}
        title={isUploading ? "Đang tải ảnh lên" : "Đổi ảnh đại diện"}
        type="button"
      >
        {isUploading ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon className="size-5" name="image" />}
      </button>
      {error ? <p className="absolute left-0 top-full mt-2 w-56 rounded-md bg-[var(--surface-panel)] px-2 py-1 text-xs text-[var(--status-error)]" role="alert">{error}</p> : null}
    </div>
  );
}
