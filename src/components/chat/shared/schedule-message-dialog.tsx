"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export type ScheduleDialogSubmitPayload = {
  body: string;
  scheduledForIso: string;
  isSpoiler: boolean;
  isSilent: boolean;
  isViewOnce: boolean;
};

function toDateInputValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function toDateDisplayValue(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
}

function parseDateDisplayValue(value: string): string | null {
  const text = value.trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  const year = Number(iso?.[1] ?? local?.[3]);
  const month = Number(iso?.[2] ?? local?.[2]);
  const day = Number(iso?.[3] ?? local?.[1]);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function toTimeInputValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseLocalDateTime(dateValue: string, timeValue: string): Date | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
  const normalizedTime = timeValue.trim().replace(/\s+/g, " ");
  const timeMatch = /^(\d{1,2})(?::|h|\.|：)(\d{2})(?:\s*(AM|PM|SA|CH))?$/i.exec(normalizedTime);
  if (!dateMatch || !timeMatch) return null;
  const [, yearText, monthText, dayText] = dateMatch;
  let hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const period = timeMatch[3]?.toLocaleUpperCase();
  if (minutes > 59) return null;
  if (period) {
    if (hours < 1 || hours > 12) return null;
    hours = period === "PM" || period === "CH" ? (hours % 12) + 12 : hours % 12;
  } else if (hours > 23) return null;
  const target = new Date(Number(yearText), Number(monthText) - 1, Number(dayText), hours, minutes, 0, 0);
  if (target.getFullYear() !== Number(yearText) || target.getMonth() !== Number(monthText) - 1 || target.getDate() !== Number(dayText)) return null;
  return target;
}

export function ScheduleMessageDialog({
  open,
  mode = "create",
  initialBody = "",
  initialScheduledForIso,
  initialSpoiler = false,
  initialSilent = false,
  initialViewOnce = false,
  onClose,
  onSubmit,
}: {
  open: boolean;
  mode?: "create" | "edit";
  initialBody?: string;
  initialScheduledForIso?: string;
  initialSpoiler?: boolean;
  initialSilent?: boolean;
  initialViewOnce?: boolean;
  onClose: () => void;
  onSubmit: (payload: ScheduleDialogSubmitPayload) => Promise<{ error: string | null }>;
}) {
  const [body, setBody] = useState(initialBody);
  const [dateValue, setDateValue] = useState("");
  const [dateText, setDateText] = useState("");
  const [timeValue, setTimeValue] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const datePickerRef = useRef<HTMLInputElement>(null);

  const [prevOpenKey, setPrevOpenKey] = useState<string | null>(null);
  const currentOpenKey = open
    ? `${mode}:${initialBody}:${initialScheduledForIso ?? ""}`
    : null;
  if (open && currentOpenKey !== prevOpenKey) {
    setPrevOpenKey(currentOpenKey);
    const now = new Date();
    const initialDate =
      initialScheduledForIso && !Number.isNaN(Date.parse(initialScheduledForIso))
        ? new Date(initialScheduledForIso)
        : new Date(now.getTime() + 15 * 60_000);
    setBody(initialBody);
    setDateValue(toDateInputValue(initialDate));
    setDateText(toDateDisplayValue(toDateInputValue(initialDate)));
    setTimeValue(toTimeInputValue(initialDate));
    setError(null);
    setIsBusy(false);
  } else if (!open && prevOpenKey !== null) {
    setPrevOpenKey(null);
  }

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  const applyDate = (date: Date) => {
    const nextDateValue = toDateInputValue(date);
    setDateValue(nextDateValue);
    setDateText(toDateDisplayValue(nextDateValue));
    setTimeValue(toTimeInputValue(date));
    setError(null);
  };

  const getBaseDate = () => {
    const resolvedIsoDate = parseDateDisplayValue(dateText) ?? dateValue;
    const current = parseLocalDateTime(resolvedIsoDate, timeValue);
    if (current && current.getTime() > Date.now()) {
      return new Date(current.getTime());
    }
    return new Date();
  };

  const advanceByMinutes = (minutesToAdd: number) => {
    const base = getBaseDate();
    applyDate(new Date(base.getTime() + minutesToAdd * 60_000));
  };

  const advanceByDays = (daysToAdd: number) => {
    const base = getBaseDate();
    base.setDate(base.getDate() + daysToAdd);
    applyDate(base);
  };

  const handleConfirm = async () => {
    const trimmed = body.trim();
    if (!trimmed) {
      setError(translateCurrentUiText("Vui lòng nhập nội dung tin nhắn."));
      return;
    }
    const resolvedIsoDate = parseDateDisplayValue(dateText) ?? dateValue;
    const target = parseLocalDateTime(resolvedIsoDate, timeValue);
    if (!target || target.getTime() <= Date.now()) {
      setError(translateCurrentUiText("Thời gian hẹn gửi phải lớn hơn hiện tại."));
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const res = await onSubmit({
        body: trimmed,
        scheduledForIso: target.toISOString(),
        isSpoiler: initialViewOnce ? false : initialSpoiler,
        isSilent: initialSilent,
        isViewOnce: initialViewOnce,
      });
      if (res.error) setError(res.error);
      else onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thể hẹn giờ tin nhắn.");
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      aria-label={translateCurrentUiText("Hẹn giờ gửi tin nhắn")}
      aria-modal="true"
      className="fixed inset-0 z-[115] flex items-center justify-center bg-black/50 p-3 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
    >
      <div
        className="max-h-[90dvh] w-full max-w-[21.5rem] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5">
          <span className="flex items-center gap-2 text-xs font-semibold">
            <Icon className="size-4 text-[var(--accent)]" name="clock" />
            <LocalizedText text={mode === "edit" ? "Sửa hẹn giờ" : "Hẹn giờ gửi"} />
          </span>
          <button
            aria-label={translateCurrentUiText("Đóng")}
            className="grid size-7 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
            onClick={onClose}
            type="button"
          >
            <Icon className="size-3.5" name="close" />
          </button>
        </div>

        <div className="space-y-3 p-4">
          <textarea
            aria-label={translateCurrentUiText("Nội dung tin nhắn")}
            autoFocus
            className="w-full resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 py-2 text-[13.5px] text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none focus-visible:border-[var(--border-strong)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            maxLength={2000}
            onChange={(event) => setBody(event.target.value)}
            placeholder={translateCurrentUiText("Nội dung hẹn gửi...")}
            rows={2}
            value={body}
          />

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              className="rounded-lg bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--foreground)]"
              onClick={() => advanceByMinutes(15)}
              type="button"
            >
              <LocalizedText text="+15 phút" />
            </button>
            <button
              className="rounded-lg bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--foreground)]"
              onClick={() => advanceByMinutes(60)}
              type="button"
            >
              <LocalizedText text="+1 giờ" />
            </button>
            <button
              className="rounded-lg bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--foreground)]"
              onClick={() => advanceByMinutes(6 * 60)}
              type="button"
            >
              <LocalizedText text="+6 giờ" />
            </button>
            <button
              className="rounded-lg bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--foreground)]"
              onClick={() => advanceByDays(1)}
              type="button"
            >
              <LocalizedText text="+1 ngày" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="relative flex min-w-0 items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] pr-1.5 focus-within:border-[var(--border-strong)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)]">
              <input
                aria-label={translateCurrentUiText("Ngày gửi")}
                className="min-w-0 w-full bg-transparent px-2.5 py-2 text-xs text-[var(--foreground)] outline-none"
                inputMode="numeric"
                onChange={(event) => {
                  const nextText = event.target.value;
                  setDateText(nextText);
                  setDateValue(parseDateDisplayValue(nextText) ?? "");
                  setError(null);
                }}
                placeholder="dd/MM/yyyy"
                value={dateText}
              />
              <button
                aria-label={translateCurrentUiText("Chọn ngày từ lịch")}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                onClick={() => {
                  const picker = datePickerRef.current;
                  if (!picker) return;
                  if (typeof picker.showPicker === "function") picker.showPicker();
                  else picker.focus();
                }}
                type="button"
              >
                <Icon className="size-4" name="calendar" />
              </button>
              <input
                aria-label={translateCurrentUiText("Chọn ngày từ lịch")}
                className="pointer-events-none absolute size-px opacity-0"
                onChange={(event) => {
                  const value = event.target.value;
                  setDateValue(value);
                  setDateText(toDateDisplayValue(value));
                  setError(null);
                }}
                ref={datePickerRef}
                tabIndex={-1}
                type="date"
                value={dateValue}
              />
            </div>
            <input
              aria-label={translateCurrentUiText("Giờ gửi")}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none focus-visible:border-[var(--border-strong)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              inputMode="numeric"
              onChange={(event) => {
                setTimeValue(event.target.value);
                setError(null);
              }}
              placeholder="HH:mm"
              type="text"
              value={timeValue}
            />
          </div>

          {error ? (
            <p className="text-[11px] font-medium text-[var(--status-error)]" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-4 py-2.5">
          <button
            className="rounded-xl px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"
            disabled={isBusy}
            onClick={onClose}
            type="button"
          >
            <LocalizedText text="Hủy" />
          </button>
          <button
            className="rounded-xl bg-[var(--accent-strong)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-foreground)] hover:brightness-110 disabled:opacity-50"
            disabled={isBusy || !body.trim()}
            onClick={() => void handleConfirm()}
            type="button"
          >
            <LocalizedText text={mode === "edit" ? "Lưu" : "Hẹn giờ"} />
          </button>
        </div>
      </div>
    </div>
  );
}
