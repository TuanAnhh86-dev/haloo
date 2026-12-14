"use client";

import { useEffect, useRef, useState } from "react";
import { ReactionCustomizer } from "@/components/chat/messages/reaction-customizer";
import { QUICK_REACTION_DEFAULTS } from "@/lib/chat/reaction-emoji-catalog";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { loadQuickReactions, saveQuickReactions } from "@/lib/chat/chat-preferences-service";
import { createClient } from "@/lib/supabase/client";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { useAppSettings } from "@/hooks/use-app-settings";

export function SettingsReactions() {
  useAppSettings();
  const [userId, setUserId] = useState<string | null>(null);
  const [emojis, setEmojis] = useState<string[]>([...QUICK_REACTION_DEFAULTS]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const committedEmojisRef = useRef<string[]>([...QUICK_REACTION_DEFAULTS]);
  const latestEmojisRef = useRef<string[]>([...QUICK_REACTION_DEFAULTS]);
  const saveVersionRef = useRef(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let isActive = true;
    void Promise.resolve().then(async () => {
      const client = createClient();
      if (!client) throw new Error("Chưa cấu hình được Supabase.");
      const { data, error: authError } = await client.auth.getUser();
      if (authError || !data.user) throw authError ?? new Error("Bạn cần đăng nhập lại.");
      const loaded = await loadQuickReactions(client, data.user.id);
      if (!isActive) return;
      setUserId(data.user.id);
      setEmojis(loaded);
      latestEmojisRef.current = loaded;
      committedEmojisRef.current = loaded;
      setError(null);
      setIsLoading(false);
    }).catch((caughtError: unknown) => {
      if (!isActive) return;
      setError(describeSupabaseError(caughtError));
      setIsLoading(false);
    });
    return () => { isActive = false; };
  }, []);

  function updateEmojis(next: string[]) {
    const client = createClient();
    if (!client || !userId) {
      setError("Chưa tải được tài khoản. Hãy tải lại trang.");
      return;
    }
    const version = ++saveVersionRef.current;
    latestEmojisRef.current = next;
    setEmojis(next);
    setIsSaving(true);
    setError(null);
    saveQueueRef.current = saveQueueRef.current.catch(() => undefined).then(async () => {
      try {
        const saved = await saveQuickReactions(client, userId, latestEmojisRef.current);
        committedEmojisRef.current = saved;
        latestEmojisRef.current = saved;
        if (saveVersionRef.current === version) {
          setEmojis(saved);
          setError(null);
        }
      } catch (caughtError) {
        if (saveVersionRef.current === version) {
          latestEmojisRef.current = committedEmojisRef.current;
          setEmojis(committedEmojisRef.current);
          setError(describeSupabaseError(caughtError));
        }
      } finally {
        if (saveVersionRef.current === version) setIsSaving(false);
      }
    });
  }

  if (isLoading) {
    return <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5 text-sm text-[var(--text-secondary)]" role="status"><LocalizedText text={"Đang tải cài đặt…"} /></p>;
  }

  if (!userId) {
    return <p className="rounded-lg border border-[var(--status-error)]/30 bg-[var(--status-error-surface)] p-4 text-sm text-[var(--status-error)]" role="alert">{error ?? translateCurrentUiText("Bạn cần đăng nhập lại để sửa cài đặt.")}</p>;
  }

  return (
    <ReactionCustomizer
      error={error}
      isSaving={isSaving}
      layout="page"
      onChange={updateEmojis}
      onReset={() => updateEmojis([...QUICK_REACTION_DEFAULTS])}
      quickReactions={emojis}
    />
  );
}
