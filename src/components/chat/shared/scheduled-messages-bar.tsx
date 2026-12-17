"use client";

import { useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ScheduleMessageDialog } from "@/components/chat/shared/schedule-message-dialog";
import { LocalizedText } from "@/components/common/localized-text";
import { useAppSettings } from "@/hooks/use-app-settings";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { ScheduledMessageRecord } from "@/types/chat";

export function ScheduledMessagesBar({
  items,
  onSendNow,
  onUpdateSchedule,
  onCancelSchedule,
}: {
  items: ScheduledMessageRecord[];
  onSendNow: (item: ScheduledMessageRecord) => Promise<void>;
  onUpdateSchedule: (
    id: string,
    updates: {
      body: string;
      scheduledForIso: string;
      isSpoiler?: boolean;
      isSilent?: boolean;
      isViewOnce?: boolean;
    },
  ) => Promise<{ error: string | null }>;
  onCancelSchedule: (id: string) => Promise<void>;
}) {
  const appSettings = useAppSettings();
  const [isExpanded, setIsExpanded] = useState(false);
  const [editingItem, setEditingItem] = useState<ScheduledMessageRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (items.length === 0) return null;

  const locale = appSettings.language === "en" ? "en-US" : "vi-VN";

  return (
    <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 px-3 py-1.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <button
          aria-expanded={isExpanded}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={() => setIsExpanded((open) => !open)}
          type="button"
        >
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
            <Icon className="size-3.5" name="clock" />
          </span>
          <span className="min-w-0 flex-1 truncate font-medium">
            <LocalizedText text="Hẹn giờ gửi" />
            <span className="ml-1.5 rounded-full bg-[var(--surface-elevated)] px-1.5 py-px text-[10px] font-semibold text-[var(--text-secondary)]">
              {items.length}
            </span>
            <span className="ml-2 font-normal text-[var(--text-secondary)]">
              {items[0].body}
            </span>
          </span>
          <span className="shrink-0 font-mono text-[11px] text-[var(--text-secondary)]">
            {new Intl.DateTimeFormat(locale, {
              hour: "2-digit",
              minute: "2-digit",
              day: "2-digit",
              month: "2-digit",
            }).format(new Date(items[0].scheduled_for))}
          </span>
          <Icon
            className={`size-3.5 shrink-0 text-[var(--text-secondary)] transition-transform ${
              isExpanded ? "rotate-90" : ""
            }`}
            name="chevron"
          />
        </button>
      </div>

      {isExpanded ? (
        <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto pb-1">
          {items.map((item) => {
            const isBusy = busyId === item.id;
            const formattedTime = new Intl.DateTimeFormat(locale, {
              hour: "2-digit",
              minute: "2-digit",
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
            }).format(new Date(item.scheduled_for));

            return (
              <div
                className="flex items-start justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/80 p-2.5"
                key={item.id}
              >
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 break-words text-xs text-[var(--foreground)]">
                    {item.body}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--text-secondary)]">
                    <span className="font-mono font-medium text-[var(--accent)]">{formattedTime}</span>
                    {item.is_spoiler ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-panel)] px-1.5 py-0.5">
                        <Icon className="size-2.5" name="sparkles" />
                        <LocalizedText text="Tin nhắn ẩn" />
                      </span>
                    ) : null}
                    {item.is_view_once ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-panel)] px-1.5 py-0.5">
                        <Icon className="size-2.5" name="view-once" />
                        <LocalizedText text="Đọc 1 lần" />
                      </span>
                    ) : null}
                    {item.is_silent ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-panel)] px-1.5 py-0.5">
                        <Icon className="size-2.5" name="bell-off" />
                        <LocalizedText text="Im lặng" />
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    aria-label={translateCurrentUiText("Gửi ngay")}
                    className="rounded-lg bg-[var(--surface-panel)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                    disabled={isBusy}
                    onClick={() => {
                      setBusyId(item.id);
                      void onSendNow(item).finally(() => setBusyId(null));
                    }}
                    type="button"
                  >
                    <LocalizedText text="Gửi ngay" />
                  </button>
                  <button
                    aria-label={translateCurrentUiText("Chỉnh sửa")}
                    className="grid size-6 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-50"
                    disabled={isBusy}
                    onClick={() => setEditingItem(item)}
                    title={translateCurrentUiText("Chỉnh sửa")}
                    type="button"
                  >
                    <Icon className="size-3.5" name="edit" />
                  </button>
                  <button
                    aria-label={translateCurrentUiText("Hủy hẹn giờ")}
                    className="grid size-6 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)] disabled:opacity-50"
                    disabled={isBusy}
                    onClick={() => {
                      setBusyId(item.id);
                      void onCancelSchedule(item.id).finally(() => setBusyId(null));
                    }}
                    title={translateCurrentUiText("Hủy hẹn giờ")}
                    type="button"
                  >
                    <Icon className="size-3.5" name="trash" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <ScheduleMessageDialog
        initialBody={editingItem?.body ?? ""}
        initialScheduledForIso={editingItem?.scheduled_for}
        initialSilent={Boolean(editingItem?.is_silent)}
        initialSpoiler={Boolean(editingItem?.is_spoiler)}
        initialViewOnce={Boolean(editingItem?.is_view_once)}
        mode="edit"
        onClose={() => setEditingItem(null)}
        onSubmit={async (payload) => {
          if (!editingItem) return { error: null };
          return onUpdateSchedule(editingItem.id, payload);
        }}
        open={Boolean(editingItem)}
      />
    </div>
  );
}
