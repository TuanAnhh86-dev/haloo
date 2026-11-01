"use client";

import { useState } from "react";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { useMessageReactions } from "@/lib/chat/message-reaction-store";
import type { MessageReaction } from "@/lib/chat/message-action-service";

export function MessageReactionList({
  messageId,
  currentUserId,
  onSelect,
}: {
  messageId: string;
  currentUserId: string | null;
  onSelect: (emoji: string) => void;
}) {
  const reactions = useMessageReactions(messageId);
  const [openEmoji, setOpenEmoji] = useState<string | null>(null);
  const grouped = new Map<string, MessageReaction[]>();
  for (const reaction of reactions.filter((entry) => entry.message_id === messageId)) {
    grouped.set(reaction.reaction_emoji, [...(grouped.get(reaction.reaction_emoji) ?? []), reaction]);
  }
  if (grouped.size === 0) return null;
  const topReactions = [...grouped.entries()]
    .sort(([, first], [, second]) => second.length - first.length)
    .slice(0, 5);

  return (
    <div aria-label="Cảm xúc của tin nhắn" className="mt-1 flex flex-wrap gap-1.5" data-message-reaction-list="true" role="group">
      {topReactions.map(([emoji, items]) => {
        const mine = items.some((item) => item.user_id === currentUserId);
        const people = new Map(items.map((item) => [
          item.user_id,
          item.profile?.display_name ?? "Người dùng Haloo",
        ]));
        const visibleCount = Math.min(items.length, 999);
        return (
          <span
            className={`relative inline-flex h-8 items-center rounded-full border pl-0.5 pr-1 transition-colors ${
              mine
                ? "border-[var(--accent)]/50 bg-[var(--active-surface)]"
                : "border-[var(--border-subtle)] bg-[var(--surface-panel)]"
            }`}
            key={emoji}
            onMouseEnter={() => setOpenEmoji(emoji)}
            onMouseLeave={() => setOpenEmoji((current) => current === emoji ? null : current)}
          >
            <button
              aria-label={`${mine ? "Gỡ cảm xúc của bạn" : "Thả"} ${emoji}; hiện có ${items.length} lượt`}
              aria-pressed={mine}
              className="grid size-7 shrink-0 place-items-center rounded-full transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => onSelect(emoji)}
              title={mine ? "Gỡ tất cả lượt cảm xúc của bạn" : "Thả cảm xúc này"}
              type="button"
            >
              <ReactionEmoji emoji={emoji} size={21} />
            </button>
            <button
              aria-label={`Xem ${items.length} lượt thả ${emoji}`}
              aria-expanded={openEmoji === emoji}
              className="min-w-6 rounded-full px-1.5 text-center text-[11px] font-medium tabular-nums text-[var(--text-secondary)] transition-colors hover:bg-white/10 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => setOpenEmoji((current) => current === emoji ? null : emoji)}
              title={`Xem ${items.length} lượt đã thả`}
              type="button"
            >
              <span className="reaction-count" key={visibleCount}>{visibleCount}</span>
            </button>
            {openEmoji === emoji ? (
              <span
                aria-label={`Thành viên đã thả ${emoji}`}
                className="absolute bottom-full left-0 z-50 mb-2 max-h-36 w-52 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1.5 shadow-lg"
                role="list"
              >
                {[...people.entries()].map(([userId, displayName]) => (
                  <span className="block truncate rounded-md px-2 py-1.5 text-xs text-[var(--foreground)]" key={userId} role="listitem">
                    {displayName}
                  </span>
                ))}
              </span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}
