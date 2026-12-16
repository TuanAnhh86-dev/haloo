"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { publishProfileUpdate } from "@/lib/auth/profile-events";
import { createClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

const AVATAR_BUCKET = "haloo-profile-avatars";
const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function ProfilePhotoEditor({
  profile,
  onFeedback,
}: {
  profile: UserProfile;
  onFeedback: (feedback: { error?: string; notice?: string }) => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [avatarUrl, setAvatarUrl] = useState(profile.avatar_url);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  function selectAvatar(file: File) {
    if (!MIME_EXTENSIONS[file.type] || file.size < 1 || file.size > 5 * 1024 * 1024) {
      onFeedback({ error: "Ảnh đại diện phải là JPEG, PNG hoặc WebP, có dung lượng tối đa 5 MB." });
      setSelectedFile(null);
      setPreviewUrl(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    onFeedback({});
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    if (inputRef.current) inputRef.current.value = "";
  }

  async function saveAvatar() {
    if (!selectedFile) return;
    const extension = MIME_EXTENSIONS[selectedFile.type];
    const client = createClient();
    if (!client) {
      onFeedback({ error: "Chưa kết nối được Supabase." });
      return;
    }
    setIsUploading(true);
    onFeedback({});
    const path = `${profile.id}/${crypto.randomUUID()}.${extension}`;
    try {
      const { error: uploadError } = await client.storage
        .from(AVATAR_BUCKET)
        .upload(path, selectedFile, { cacheControl: "3600", contentType: selectedFile.type, upsert: false });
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
      setSelectedFile(null);
      setPreviewUrl(null);
      onFeedback({ notice: "Đã cập nhật ảnh đại diện." });
      publishProfileUpdate({ avatar_url: publicUrl });
      router.refresh();
    } catch (caughtError) {
      onFeedback({ error: describeSupabaseError(caughtError) });
    } finally {
      setIsUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="relative z-10 flex shrink-0 flex-col items-center gap-2">
      <div className="relative">
        <ProfileAvatar
          className="size-20 border-4 border-[var(--surface-panel)] text-2xl shadow-sm sm:size-24 sm:text-3xl"
          profile={{ ...profile, avatar_url: previewUrl ?? avatarUrl }}
        />
        {previewUrl ? <span className="absolute inset-0 rounded-full border-4 border-[var(--accent)]" title={translateCurrentUiText("Ảnh xem trước")} /> : null}
        <input
          accept="image/jpeg,image/png,image/webp"
          aria-label={translateCurrentUiText("Chọn ảnh đại diện")}
          className="sr-only"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) selectAvatar(file);
          }}
          ref={inputRef}
          type="file"
        />
        <button
          aria-label={translateCurrentUiText("Chọn ảnh đại diện mới")}
          className="absolute bottom-0 right-0 grid size-8 place-items-center rounded-full border-2 border-[var(--surface-panel)] bg-[var(--surface-elevated)] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60 sm:size-9"
          disabled={isUploading}
          onClick={() => inputRef.current?.click()}
          title={translateCurrentUiText("Chọn ảnh đại diện")}
          type="button"
        >
          <Icon className="size-4" name="camera" />
        </button>
      </div>
      {selectedFile ? (
        <div className="flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-1 shadow-lg">
          <button className="min-h-8 rounded-full px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50" disabled={isUploading} onClick={() => { setSelectedFile(null); setPreviewUrl(null); onFeedback({}); }} type="button">{translateCurrentUiText("Hủy")}</button>
          <button className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-foreground)] hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50" disabled={isUploading} onClick={() => void saveAvatar()} type="button">
            {isUploading ? <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
            {isUploading ? translateCurrentUiText("Đang lưu…") : translateCurrentUiText("Lưu ảnh")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
