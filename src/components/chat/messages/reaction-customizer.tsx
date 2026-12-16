"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { EMOJI_CATALOG, searchEmojiCatalog } from "@/lib/chat/reaction-emoji-catalog";
import { useAppSettings } from "@/hooks/use-app-settings";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export function ReactionCustomizer({
  quickReactions,
  isSaving,
  error,
  onChange,
  onReset,
  layout = "popover",
}: {
  quickReactions: string[];
  isSaving: boolean;
  error: string | null;
  onChange: (emojis: string[]) => void;
  onReset: () => void;
  layout?: "popover" | "page";
}) {
  const [query, setQuery] = useState("");
  useAppSettings();
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [shakingIndex, setShakingIndex] = useState<number | null>(null);
  const shakeTimeoutRef = useRef<number | null>(null);
  const filteredEmojis = useMemo(() => searchEmojiCatalog(query, "All"), [query]);

  useEffect(() => () => {
    if (shakeTimeoutRef.current !== null) window.clearTimeout(shakeTimeoutRef.current);
  }, []);

  function shakeSlot(index: number) {
    setShakingIndex(index);
    if (shakeTimeoutRef.current !== null) window.clearTimeout(shakeTimeoutRef.current);
    shakeTimeoutRef.current = window.setTimeout(() => {
      setShakingIndex((current) => current === index ? null : current);
      shakeTimeoutRef.current = null;
    }, 520);
  }

  function selectEmoji(emoji: string) {
    const existingIndex = quickReactions.indexOf(emoji);
    if (existingIndex >= 0) {
      setEditingIndex(existingIndex);
      shakeSlot(existingIndex);
      return;
    }
    if (editingIndex !== null && editingIndex < quickReactions.length) {
      const next = [...quickReactions];
      next[editingIndex] = emoji;
      onChange(next);
      shakeSlot(editingIndex);
      return;
    }
  }

  return (
    <section
      aria-label={translateCurrentUiText("Tùy chỉnh thanh reaction")}
      className={layout === "page"
        ? "flex max-h-[min(44rem,75dvh)] w-full flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 sm:p-5"
        : "flex max-h-[min(36rem,75dvh)] w-[min(23rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 shadow-2xl"}
      data-message-emoji-picker={layout === "popover" ? "true" : undefined}
      role={layout === "popover" ? "dialog" : undefined}
    >
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-[var(--foreground)]"><LocalizedText text={"Tùy chỉnh cảm xúc nhanh"} /></h3>
        </div>
        <button
          className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={() => { onReset(); setEditingIndex(null); setShakingIndex(null); }}
          type="button"
        >
          <LocalizedText text={"Mặc định"} /></button>
      </header>

      <div className="mt-3" aria-label={translateCurrentUiText("Emoji trên thanh nhanh")}>
        <div className="grid grid-cols-5 gap-1">
          {quickReactions.map((emoji, index) => {
            const name = EMOJI_CATALOG.find((entry) => entry.emoji === emoji)?.name ?? emoji;
            return (
              <div className="grid place-items-center" key={`${emoji}:${index}`}>
                <button
                  aria-label={`Chọn vị trí ${index + 1}: ${name} để thay thế`}
                  aria-pressed={editingIndex === index}
                  className={`grid size-10 place-items-center rounded-full transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${editingIndex === index ? "bg-[var(--active-surface)] ring-1 ring-[var(--accent)]" : ""} ${shakingIndex === index ? "reaction-slot-shake" : ""}`}
                  onClick={() => { setEditingIndex(index); shakeSlot(index); }}
                  type="button"
                >
                  <ReactionEmoji emoji={emoji} size={26} />
                </button>
              </div>
            );
          })}
        </div>
        {editingIndex !== null && quickReactions[editingIndex] ? (
          <p className="mt-1 text-[10px] text-[var(--text-secondary)]"><LocalizedText text={"Đang thay vị trí "} />{editingIndex + 1}</p>
        ) : (
          <p className="mt-1 text-[10px] text-[var(--text-secondary)]"><LocalizedText text={"Chọn một vị trí ở trên để thay biểu tượng."} /></p>
        )}
      </div>

      <label className="mt-3 block">
        <span className="sr-only"><LocalizedText text={"Tìm emoji"} /></span>
        <input
          aria-label={translateCurrentUiText("Tìm emoji theo tên hoặc từ khóa")}
          className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)]"
          onChange={(event) => setQuery(event.target.value)}
          placeholder={translateCurrentUiText("Tìm emoji…")}
          type="search"
          value={query}
        />
      </label>

      <div aria-label={translateCurrentUiText("Kết quả emoji")} className="mt-2 min-h-0 flex-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2" role="grid">
        {filteredEmojis.length ? (
          <div className="grid grid-cols-6 gap-1 sm:grid-cols-8">
            {filteredEmojis.map((entry) => {
              const selected = quickReactions.includes(entry.emoji);
              return (
                <button
                  aria-label={`${selected ? "Đã có trên thanh nhanh" : editingIndex === null ? "Chọn một vị trí phía trên trước khi thay bằng" : `Thay vị trí ${editingIndex + 1} bằng`}: ${entry.name}`}
                  aria-pressed={selected}
                  className={`grid size-9 place-items-center rounded-lg transition duration-100 hover:scale-110 hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${selected ? "bg-[var(--active-surface)] ring-1 ring-[var(--accent)]" : ""} ${editingIndex === null && !selected ? "opacity-45" : ""}`}
                  disabled={selected || editingIndex === null}
                  key={`${entry.category}:${entry.emoji}`}
                  onClick={() => selectEmoji(entry.emoji)}
                  type="button"
                >
                  <ReactionEmoji emoji={entry.emoji} size={25} />
                </button>
              );
            })}
          </div>
        ) : (
          <p className="px-2 py-6 text-center text-xs text-[var(--text-secondary)]"><LocalizedText text={"Không tìm thấy emoji phù hợp."} /></p>
        )}
      </div>
      <p aria-live="polite" className="mt-2 min-h-4 text-[10px] text-[var(--text-secondary)]">
        {error ?? translateCurrentUiText(isSaving ? "Đang đồng bộ cài đặt…" : "Đã đồng bộ trên tài khoản của bạn.")}
      </p>
    </section>
  );
}
