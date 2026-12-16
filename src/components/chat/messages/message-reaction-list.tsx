"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { useMessageReactions } from "@/lib/chat/message-reaction-store";
import { useAppSettings } from "@/hooks/use-app-settings";
import type { MessageReaction } from "@/lib/chat/message-action-service";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export function MessageReactionList({
  messageId,
  currentUserId,
  isGroupConversation,
  onSelect,
}: {
  messageId: string;
  currentUserId: string | null;
  isGroupConversation: boolean;
  onSelect: (emoji: string) => void;
}) {
  const reactions = useMessageReactions(messageId);
  useAppSettings();
  const listRef = useRef<HTMLDivElement>(null);
  const [openEmoji, setOpenEmoji] = useState<string | null>(null);
  const grouped = new Map<string, MessageReaction[]>();
  for (const reaction of reactions.filter((entry) => entry.message_id === messageId)) {
    grouped.set(reaction.reaction_emoji, [...(grouped.get(reaction.reaction_emoji) ?? []), reaction]);
  }
  const topReactions = [...grouped.entries()]
    .sort(([, first], [, second]) => second.length - first.length)
    .slice(0, 5);

  useEffect(() => {
    if (!openEmoji) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenEmoji(null);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [openEmoji]);

  useLayoutEffect(() => {
    const interaction = listRef.current?.closest<HTMLElement>("[data-message-interaction]");
    if (!interaction) return;
    if (grouped.size) interaction.dataset.hasReactions = "true";
    else interaction.removeAttribute("data-has-reactions");
    return () => interaction.removeAttribute("data-has-reactions");
  }, [grouped.size]);

  if (grouped.size === 0) return null;

  return (
    <div
      aria-label={translateCurrentUiText("Cảm xúc của tin nhắn")}
      className="absolute right-0 top-full z-[65] -translate-y-[35%]"
      data-message-reaction-list="true"
      ref={listRef}
      role="group"
    >
      <div
        className="reaction-pill-pop inline-flex max-w-[min(100vw,22rem)] items-center gap-1.5 rounded-full bg-[var(--surface-elevated)] px-2 py-1 ring-2 ring-[var(--chat-canvas)] shadow-sm transition-transform duration-150 hover:scale-110"
        key={reactions.length}
      >
        {topReactions.map(([emoji, items], index) => {
        const mine = items.some((item) => item.user_id === currentUserId);
        const people = [...new Map(items.map((item) => [
          item.user_id,
          {
            id: item.user_id,
            username: null,
            display_name: item.profile?.display_name ?? translateCurrentUiText("Người dùng Haloo"),
            avatar_url: item.profile?.avatar_url ?? null,
          },
        ])).values()];
        return (
          <span
            className={`relative inline-flex size-[21px] shrink-0 items-center justify-center transition-transform hover:z-10 ${
              index > 0 ? "-ml-1" : ""
            }`}
            key={emoji}
          >
            <button
              aria-label={`Xem ${items.length} lượt thả ${emoji}`}
              aria-expanded={openEmoji === emoji}
              className="grid size-full place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => setOpenEmoji((current) => current === emoji ? null : emoji)}
              type="button"
            >
              <ReactionEmoji emoji={emoji} size={17} />
            </button>
            {openEmoji === emoji ? (
              createPortal(
                <div className="fixed inset-0 z-[1200] grid place-items-center p-4">
                  <button
                    aria-label={translateCurrentUiText("Đóng danh sách cảm xúc")}
                    className="absolute inset-0 cursor-default bg-[var(--overlay-backdrop)]"
                    onClick={() => setOpenEmoji(null)}
                    type="button"
                  />
                  <section
                    aria-labelledby={`reaction-dialog-title-${messageId}-${encodeURIComponent(emoji)}`}
                    aria-modal="true"
                    className="relative z-10 flex max-h-[min(28rem,80dvh)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-2xl"
                    role="dialog"
                  >
                    <header className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
                      <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]" id={`reaction-dialog-title-${messageId}-${encodeURIComponent(emoji)}`}>
                        <ReactionEmoji emoji={emoji} size={20} />
                        {items.length} <LocalizedText text={"lượt cảm xúc"} /></h2>
                      <button
                        aria-label={translateCurrentUiText("Đóng")}
                        className="grid size-8 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        onClick={() => setOpenEmoji(null)}
                        type="button"
                      >
                        <Icon className="size-4" name="close" />
                      </button>
                    </header>
                    <div aria-label={`Người đã thả ${emoji}`} className="min-h-0 overflow-y-auto p-2" role="list">
                      {people.map((person) => (
                        <div className="flex min-h-12 items-center gap-3 rounded-lg px-2 py-1.5" key={person.id} role="listitem">
                          <ProfileAvatar className="size-8 text-xs" profile={person} />
                          <span className="min-w-0 flex-1 truncate text-sm text-[var(--foreground)]">{person.display_name}</span>
                          {person.id === currentUserId ? (
                            <span className="text-xs text-[var(--text-muted)]"><LocalizedText text={"Bạn"} /></span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                    <footer className="border-t border-[var(--border-subtle)] p-2">
                      <button
                        className="min-h-9 w-full rounded-lg px-3 text-sm font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        onClick={() => {
                          setOpenEmoji(null);
                          onSelect(emoji);
                        }}
                        type="button"
                      >
                        {mine ? translateCurrentUiText("Gỡ cảm xúc của bạn") : translateCurrentUiText("Thả cảm xúc này")}
                      </button>
                    </footer>
                  </section>
                </div>,
                document.body,
              )
            ) : null}
          </span>
        );
      })}
        {isGroupConversation || reactions.length > 1 ? (
          <button
            aria-label={`Xem người đã thả cảm xúc; tổng cộng ${Math.min(reactions.length, 999)} lượt`}
            aria-expanded={Boolean(openEmoji)}
            className="rounded-full text-center text-[13px] font-medium leading-none tabular-nums text-[var(--text-secondary)] transition-colors hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => setOpenEmoji((current) => current === topReactions[0]?.[0] ? null : topReactions[0]?.[0] ?? null)}
            type="button"
          >
            <span className="reaction-count" key={reactions.length}>{Math.min(reactions.length, 999)}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
