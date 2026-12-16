"use client";

import { useEffect, useMemo, useState } from "react";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { OpenMojiText } from "@/components/chat/messages/openmoji-text";
import { Icon } from "@/components/chat/shared/chat-icons";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { useAppSettings } from "@/hooks/use-app-settings";
import type { ChatMessage, Conversation } from "@/types/chat";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export function MessageForwardDialog({
  messages,
  conversations,
  busy,
  error,
  onClose,
  onForward,
}: {
  messages: ChatMessage[];
  conversations: Conversation[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onForward: (conversationIds: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  useAppSettings();
  const [selected, setSelected] = useState<string[]>([]);
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const visibleConversations = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return conversations.filter((conversation) =>
      !normalized || conversation.participant.display_name.toLocaleLowerCase().includes(normalized) ||
      conversation.participant.username?.toLocaleLowerCase().includes(normalized),
    );
  }, [conversations, search]);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) closeWithAnimation();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, closeWithAnimation]);

  return (
    <div className="motion-overlay fixed inset-0 z-[60] grid place-items-center bg-[var(--overlay-backdrop)] backdrop-blur-sm p-4" data-motion-closing={isClosing || undefined} role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) closeWithAnimation();
    }}>
      <section aria-labelledby="forward-dialog-title" aria-modal="true" className="flex max-h-[min(42rem,90dvh)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-xl" data-motion-closing={isClosing || undefined} role="dialog">
        <header className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <h2 className="text-base font-semibold text-[var(--foreground)]" id="forward-dialog-title"><LocalizedText text={"Chuyển tiếp tin nhắn"} /></h2>
          <button aria-label={translateCurrentUiText("Đóng")} className="grid size-9 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]" disabled={busy} onClick={closeWithAnimation} type="button"><LocalizedText text={"×"} /></button>
        </header>
        <div className="p-4">
          <div className="mb-3 max-h-28 space-y-1 overflow-y-auto rounded-lg bg-[var(--surface-elevated)] p-3 text-xs text-[var(--text-secondary)]">
            {messages.slice(0, 4).map((message) => {
              const isVoice = message.attachments?.some(
                (att) =>
                  att.mime_type.startsWith("audio/") ||
                  att.file_name.toLowerCase().startsWith("tin-nhan-thoai-"),
              );
              const preview = isVoice
                ? translateCurrentUiText("Tin nhắn thoại")
                : message.attachments?.length
                  ? `${translateCurrentUiText("Tệp đính kèm")} · ${message.attachments.length} ${translateCurrentUiText("tệp")}`
                  : message.body;
              return (
                <p className="truncate" key={message.id}>
                  <OpenMojiText text={preview} />
                </p>
              );
            })}
            {messages.length > 4 ? <p><LocalizedText text={"và "} />{messages.length - 4} <LocalizedText text={"tin nhắn khác"} /></p> : null}
          </div>
          <input aria-label={translateCurrentUiText("Tìm hội thoại nhận")} className="h-10 w-full rounded-lg bg-[var(--surface-input)] px-3 text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--text-secondary)] focus:ring-2 focus:ring-[var(--accent)]" onChange={(event) => setSearch(event.target.value)} placeholder={translateCurrentUiText("Tìm người hoặc hội thoại")} value={search} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          {visibleConversations.length === 0 ? <p className="px-2 py-5 text-center text-sm text-[var(--text-secondary)]"><LocalizedText text={"Không tìm thấy hội thoại."} /></p> : null}
          {visibleConversations.map((conversation) => {
            const checked = selected.includes(conversation.id);
            return (
              <button aria-pressed={checked} className={`flex min-h-14 w-full items-center gap-3 rounded-lg px-3 text-left ${checked ? "bg-[var(--active-surface)]" : "hover:bg-[var(--surface-elevated)]"}`} key={conversation.id} onClick={() => setSelected((current) => checked ? current.filter((id) => id !== conversation.id) : [...current, conversation.id])} type="button">
                <ProfileAvatar className="size-10 text-xs" profile={conversation.participant} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--foreground)]">{conversation.participant.display_name}</span>
                <span
                  aria-hidden="true"
                  className={`grid size-5 shrink-0 place-items-center rounded-full border transition-colors ${
                    checked
                      ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                      : "border-[var(--border-subtle)] text-transparent"
                  }`}
                >
                  {checked ? <Icon className="size-3.5 stroke-[2.5]" name="check" /> : null}
                </span>
              </button>
            );
          })}
        </div>
        {error ? <p className="px-5 pb-2 text-xs text-[var(--status-error)]" role="alert"><LocalizedText text={error ?? ""} /></p> : null}
        <footer className="flex justify-end gap-2 border-t border-[var(--border-subtle)] p-4">
          <button className="min-h-10 rounded-lg px-4 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]" disabled={busy} onClick={closeWithAnimation} type="button"><LocalizedText text={"Hủy"} /></button>
          <button className="min-h-10 rounded-lg bg-[var(--accent-strong)] px-4 text-sm font-semibold text-[var(--accent-foreground)] disabled:opacity-50" disabled={busy || selected.length === 0} onClick={() => onForward(selected)} type="button">{busy ? translateCurrentUiText("Đang chuyển tiếp…") : `${translateCurrentUiText("Chuyển tiếp")}${selected.length ? ` (${selected.length})` : ""}`}</button>
        </footer>
      </section>
    </div>
  );
}
