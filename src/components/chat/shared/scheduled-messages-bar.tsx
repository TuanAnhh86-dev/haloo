"use client";

import { useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import { useAppSettings } from "@/hooks/use-app-settings";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { ScheduledMessageRecord } from "@/types/chat";

function toLocalDateTimeInputValue(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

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
    updates: { body: string; scheduledForIso: string },
  ) => Promise<{ error: string | null }>;
  onCancelSchedule: (id: string) => Promise<void>;
}) {
  const appSettings = useAppSettings();
  const [isExpanded, setIsExpanded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");
  const [editDateTime, setEditDateTime] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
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
          <span className="shrink-0 text-[11px] text-[var(--text-secondary)]">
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
            const isEditing = editingId === item.id;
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
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/80 p-2"
                key={item.id}
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <textarea
                      className="w-full resize-none rounded-lg bg-[var(--surface-input)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                      maxLength={2000}
                      onChange={(event) => setEditBody(event.target.value)}
                      rows={2}
                      value={editBody}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        className="min-w-0 flex-1 rounded-lg bg-[var(--surface-input)] px-2 py-1 text-xs text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        onChange={(event) => setEditDateTime(event.target.value)}
                        type="datetime-local"
                        value={editDateTime}
                      />
                      <button
                        className="rounded-lg px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingId(null);
                          setEditError(null);
                        }}
                        type="button"
                      >
                        <LocalizedText text="Hủy" />
                      </button>
                      <button
                        className="rounded-lg bg-[var(--accent-strong)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-foreground)] disabled:opacity-50"
                        disabled={isBusy}
                        onClick={() => {
                          const trimmed = editBody.trim();
                          const targetTime = new Date(editDateTime);
                          if (!trimmed) {
                            setEditError(translateCurrentUiText("Nội dung tin nhắn không được để trống."));
                            return;
                          }
                          if (Number.isNaN(targetTime.getTime()) || targetTime.getTime() <= Date.now()) {
                            setEditError(translateCurrentUiText("Thời gian hẹn gửi phải lớn hơn hiện tại."));
                            return;
                          }
                          setBusyId(item.id);
                          setEditError(null);
                          void onUpdateSchedule(item.id, {
                            body: trimmed,
                            scheduledForIso: targetTime.toISOString(),
                          })
                            .then((res) => {
                              if (res.error) setEditError(res.error);
                              else setEditingId(null);
                            })
                            .finally(() => setBusyId(null));
                        }}
                        type="button"
                      >
                        <LocalizedText text="Lưu" />
                      </button>
                    </div>
                    {editError ? (
                      <p className="text-[11px] text-[var(--status-error)]" role="alert">
                        {editError}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 break-words text-xs text-[var(--foreground)]">
                        {item.body}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-[var(--text-secondary)]">
                        <span>{formattedTime}</span>
                        {item.is_spoiler ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-panel)] px-1.5 py-0.5">
                            <Icon className="size-2.5" name="eye-off" />
                            <LocalizedText text="Tin nhắn ẩn" />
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
                        onClick={() => {
                          setEditingId(item.id);
                          setEditBody(item.body);
                          setEditDateTime(toLocalDateTimeInputValue(item.scheduled_for));
                          setEditError(null);
                        }}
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
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
