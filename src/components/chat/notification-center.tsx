"use client";

import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { UserNotificationRecord } from "@/types/chat";

export function NotificationCenter({
  items,
  isLoading,
  onMarkAllRead,
  onOpen,
}: {
  items: UserNotificationRecord[];
  isLoading: boolean;
  onMarkAllRead: () => void;
  onOpen: (item: UserNotificationRecord) => void;
}) {
  const unreadCount = items.filter((item) => !item.read_at).length;
  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={translateCurrentUiText("Thông báo")}>
      <header className="flex items-center justify-between gap-2 px-3 pb-2 pt-3">
        <span className="text-xs font-medium text-[var(--text-muted)]">
          {items.length} <LocalizedText text="thông báo" />
        </span>
        <button
          className="rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--surface-elevated)] disabled:opacity-50"
          disabled={unreadCount === 0}
          onClick={onMarkAllRead}
          type="button"
        >
          <LocalizedText text="Đánh dấu tất cả đã đọc" />
        </button>
      </header>
      {isLoading ? (
        <div aria-label={translateCurrentUiText("Đang tải thông báo")} className="space-y-3 px-3 py-4" role="status">
          {[0, 1, 2, 3].map((item) => (
            <div className="flex items-center gap-3" key={item}>
              <span className="size-10 animate-pulse rounded-full bg-[var(--surface-elevated)] motion-reduce:animate-none" />
              <span className="flex-1 space-y-2"><span className="block h-3 w-3/4 animate-pulse rounded bg-[var(--surface-elevated)] motion-reduce:animate-none" /><span className="block h-3 w-1/2 animate-pulse rounded bg-[var(--surface-elevated)] motion-reduce:animate-none" /></span>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-5 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-muted)]"><Icon className="size-5" name="bell" /></span>
          <p className="mt-3 text-sm font-medium text-[var(--foreground)]"><LocalizedText text="Bạn đã cập nhật." /></p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]"><LocalizedText text="Thông báo mới sẽ xuất hiện ở đây." /></p>
        </div>
      ) : (
        <div className="chat-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
          {items.map((item) => {
            const actor = item.actor;
            const fallback = item.kind === "friend_request"
              ? "đã gửi lời mời kết bạn"
              : item.kind === "friend_accepted"
                ? "đã chấp nhận lời mời kết bạn"
                : item.kind === "message_request"
                  ? "đã gửi tin nhắn chờ"
                  : item.kind === "group_join_request"
                    ? "có yêu cầu tham gia nhóm"
                    : item.kind === "mention"
                      ? "đã nhắc đến bạn trong đoạn chat"
                      : "cuộc gọi nhỡ";
            const time = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" }).format(new Date(item.created_at));
            return (
              <button
                aria-label={`${actor?.display_name ?? translateCurrentUiText("Người dùng Haloo")} ${item.body?.trim() || translateCurrentUiText(fallback)}`}
                className={`flex min-h-[68px] w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] ${item.read_at ? "" : "bg-[var(--active-surface)]/65"}`}
                key={item.id}
                onClick={() => onOpen(item)}
                type="button"
              >
                {actor ? <ProfileAvatar className="size-10 shrink-0 text-xs" profile={actor} /> : <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="bell" /></span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[var(--foreground)]">{actor?.display_name ?? translateCurrentUiText("Haloo")}</span>
                  <span className="mt-0.5 block line-clamp-2 text-xs leading-4 text-[var(--text-secondary)]">{item.body?.trim() || <LocalizedText text={fallback} />}</span>
                  <time className="mt-1 block text-[10px] text-[var(--text-muted)]" dateTime={item.created_at}>{time}</time>
                </span>
                {!item.read_at ? <span aria-label={translateCurrentUiText("Chưa đọc")} className="size-2 shrink-0 rounded-full bg-[var(--accent)]" /> : null}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
