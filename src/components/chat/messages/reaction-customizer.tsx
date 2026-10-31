"use client";

import { useMemo, useState } from "react";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { EMOJI_CATEGORIES, EMOJI_CATALOG, MAX_QUICK_REACTIONS, searchEmojiCatalog } from "@/lib/chat/reaction-emoji-catalog";
import type { EmojiCategoryId } from "@/lib/chat/reaction-emoji-catalog";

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
  const [category, setCategory] = useState<EmojiCategoryId | "All">("All");
  const [editingIndex, setEditingIndex] = useState<number | null>(0);
  const filteredEmojis = useMemo(() => searchEmojiCatalog(query, category), [query, category]);

  function selectEmoji(emoji: string) {
    const existingIndex = quickReactions.indexOf(emoji);
    if (existingIndex >= 0) {
      setEditingIndex(existingIndex);
      return;
    }
    if (editingIndex !== null && editingIndex < quickReactions.length) {
      const next = [...quickReactions];
      next[editingIndex] = emoji;
      onChange(next);
      return;
    }
    if (quickReactions.length < MAX_QUICK_REACTIONS) {
      onChange([...quickReactions, emoji]);
      setEditingIndex(quickReactions.length);
    }
  }

  function removeEmoji(index: number) {
    if (quickReactions.length <= 1) return;
    const next = quickReactions.filter((_, itemIndex) => itemIndex !== index);
    onChange(next);
    setEditingIndex(next.length ? Math.min(index, next.length - 1) : null);
  }

  return (
    <section
      aria-label="Tùy chỉnh thanh reaction"
      className={layout === "page"
        ? "flex max-h-[min(44rem,75dvh)] w-full flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 sm:p-5"
        : "flex max-h-[min(36rem,75dvh)] w-[min(23rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 shadow-2xl"}
      data-message-emoji-picker={layout === "popover" ? "true" : undefined}
      role={layout === "popover" ? "dialog" : undefined}
    >
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-[var(--foreground)]">Tùy chỉnh cảm xúc nhanh</h3>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">Chọn vị trí cần thay thế rồi chọn emoji mới.</p>
        </div>
        <button
          className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-white/10 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={() => { onReset(); setEditingIndex(0); }}
          type="button"
        >
          Mặc định
        </button>
      </header>

      <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2" aria-label="Emoji trên thanh nhanh">
        <p className="mb-1.5 text-[10px] text-[var(--text-secondary)]">Thanh reaction nhanh</p>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {quickReactions.map((emoji, index) => {
            const name = EMOJI_CATALOG.find((entry) => entry.emoji === emoji)?.name ?? emoji;
            return (
              <div className="relative shrink-0" key={`${emoji}:${index}`}>
                <button
                  aria-label={`Vị trí ${index + 1}: ${name}`}
                  aria-pressed={editingIndex === index}
                  className={`grid size-10 place-items-center rounded-lg transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${editingIndex === index ? "bg-[var(--active-surface)] ring-1 ring-[var(--accent)]" : ""}`}
                  onClick={() => setEditingIndex(index)}
                  title={name}
                  type="button"
                >
                  <ReactionEmoji emoji={emoji} size={26} />
                </button>
                <button
                  aria-label={`Bỏ ${name} khỏi thanh nhanh`}
                  className="absolute -right-1 -top-1 grid size-4 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[10px] leading-none text-[var(--text-secondary)] hover:text-[var(--status-error)] disabled:hidden"
                  disabled={quickReactions.length <= 1}
                  onClick={() => removeEmoji(index)}
                  type="button"
                >×</button>
              </div>
            );
          })}
          {quickReactions.length < MAX_QUICK_REACTIONS ? (
            <button
              aria-label="Thêm vị trí reaction nhanh"
              aria-pressed={editingIndex === null}
              className={`grid size-10 shrink-0 place-items-center rounded-lg border border-dashed border-[var(--border-subtle)] text-lg text-[var(--text-secondary)] hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${editingIndex === null ? "ring-1 ring-[var(--accent)]" : ""}`}
              onClick={() => setEditingIndex(null)}
              type="button"
            >+</button>
          ) : null}
        </div>
        {editingIndex !== null && quickReactions[editingIndex] ? (
          <p className="mt-1 text-[10px] text-[var(--text-secondary)]">Đang sửa vị trí {editingIndex + 1}</p>
        ) : editingIndex === null ? (
          <p className="mt-1 text-[10px] text-[var(--text-secondary)]">Emoji được chọn sẽ thêm vào cuối thanh.</p>
        ) : null}
      </div>

      <label className="mt-3 block">
        <span className="sr-only">Tìm emoji</span>
        <input
          aria-label="Tìm emoji theo tên hoặc từ khóa"
          className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)]"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Tìm emoji…"
          type="search"
          value={query}
        />
      </label>

      <div aria-label="Danh mục emoji" className="mt-2 flex gap-1 overflow-x-auto pb-1" role="tablist">
        {(["All", ...EMOJI_CATEGORIES] as Array<EmojiCategoryId | "All">).map((item) => (
          <button
            aria-selected={category === item}
            className={`shrink-0 rounded-md px-2 py-1.5 text-[11px] transition-colors ${category === item ? "bg-[var(--active-surface)] text-[var(--foreground)]" : "text-[var(--text-secondary)] hover:bg-white/5"}`}
            key={item}
            onClick={() => setCategory(item)}
            role="tab"
            type="button"
          >
            {item === "All" ? "Tất cả" : item}
          </button>
        ))}
      </div>

      <div aria-label="Kết quả emoji" className="mt-2 min-h-0 flex-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2" role="grid">
        {filteredEmojis.length ? (
          <div className="grid grid-cols-6 gap-1 sm:grid-cols-8">
            {filteredEmojis.map((entry) => {
              const selected = quickReactions.includes(entry.emoji);
              const atLimit = quickReactions.length >= MAX_QUICK_REACTIONS;
              return (
                <button
                  aria-label={`${selected ? "Đã có trên thanh nhanh" : atLimit ? "Đã đủ số lượng" : editingIndex === null ? "Thêm" : `Thay thế vị trí ${editingIndex + 1} bằng`}: ${entry.name}`}
                  aria-pressed={selected}
                  className={`grid size-9 place-items-center rounded-lg transition duration-100 hover:scale-110 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${selected ? "bg-[var(--active-surface)] ring-1 ring-[var(--accent)]" : ""} ${atLimit && !selected ? "opacity-40" : ""}`}
                  disabled={selected || (atLimit && editingIndex === null)}
                  key={`${entry.category}:${entry.emoji}`}
                  onClick={() => selectEmoji(entry.emoji)}
                  title={entry.name}
                  type="button"
                >
                  <ReactionEmoji emoji={entry.emoji} size={25} />
                </button>
              );
            })}
          </div>
        ) : (
          <p className="px-2 py-6 text-center text-xs text-[var(--text-secondary)]">Không tìm thấy emoji phù hợp.</p>
        )}
      </div>
      <p aria-live="polite" className="mt-2 min-h-4 text-[10px] text-[var(--text-secondary)]">
        {error ?? (isSaving ? "Đang đồng bộ cài đặt…" : "Đã đồng bộ trên tài khoản của bạn.")}
      </p>
    </section>
  );
}
