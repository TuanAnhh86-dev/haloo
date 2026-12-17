"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import { useAppSettings } from "@/hooks/use-app-settings";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export type ScheduleDialogSubmitPayload = {
  body: string;
  scheduledForIso: string;
  isSpoiler: boolean;
  isSilent: boolean;
  isViewOnce: boolean;
};

function toDateKey(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function buildDateTime(dateKey: string, hour: number, minute: number) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hour, minute, 0, 0);
}

function formatClock(hour: number, minute: number) {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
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
  const appSettings = useAppSettings();
  const locale = appSettings.language === "en" ? "en-US" : "vi-VN";
  const nativeDateRef = useRef<HTMLInputElement | null>(null);

  const [body, setBody] = useState(initialBody);
  const [selectedDateKey, setSelectedDateKey] = useState("");
  const [selectedHour, setSelectedHour] = useState(8);
  const [selectedMinute, setSelectedMinute] = useState(0);
  const [isSpoiler, setIsSpoiler] = useState(initialSpoiler);
  const [isSilent, setIsSilent] = useState(initialSilent);
  const [isViewOnce, setIsViewOnce] = useState(initialViewOnce);
  const [baseDayKey, setBaseDayKey] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync cleanly whenever opened with new initial props
  const [prevOpenKey, setPrevOpenKey] = useState<string | null>(null);
  const currentOpenKey = open
    ? `${mode}:${initialBody}:${initialScheduledForIso ?? ""}:${initialSpoiler}:${initialSilent}:${initialViewOnce}`
    : null;
  if (open && currentOpenKey !== prevOpenKey) {
    setPrevOpenKey(currentOpenKey);
    const now = new Date();
    const initialDate =
      initialScheduledForIso && !Number.isNaN(Date.parse(initialScheduledForIso))
        ? new Date(initialScheduledForIso)
        : new Date(now.getTime() + 15 * 60_000);
    setBaseDayKey(toDateKey(now));
    setBody(initialBody);
    setSelectedDateKey(toDateKey(initialDate));
    setSelectedHour(initialDate.getHours());
    setSelectedMinute(initialDate.getMinutes());
    setIsSpoiler(initialViewOnce ? false : initialSpoiler);
    setIsSilent(initialSilent);
    setIsViewOnce(initialViewOnce);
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

  const dayChips = useMemo(() => {
    if (!baseDayKey) return [];
    const [y, m, d] = baseDayKey.split("-").map(Number);
    return Array.from({ length: 7 }, (_, offset) => {
      const date = new Date(y, (m || 1) - 1, (d || 1) + offset, 12, 0, 0, 0);
      const key = toDateKey(date);
      const dayNum = String(date.getDate()).padStart(2, "0");
      const monthNum = String(date.getMonth() + 1).padStart(2, "0");
      const weekday =
        offset === 0
          ? translateCurrentUiText("Hôm nay")
          : offset === 1
            ? translateCurrentUiText("Ngày mai")
            : new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date);
      return {
        key,
        topLabel: weekday,
        subLabel: `${dayNum}/${monthNum}`,
      };
    });
  }, [baseDayKey, locale]);

  const quickPresets = useMemo(() => {
    if (!baseDayKey) return [];
    const [y, m, d] = baseDayKey.split("-").map(Number);
    const now = new Date();
    const in15 = new Date(now.getTime() + 15 * 60_000);
    const in60 = new Date(now.getTime() + 60 * 60_000);
    const morningTomorrow = new Date(y, (m || 1) - 1, (d || 1) + 1, 8, 0, 0, 0);
    const eveningTarget =
      now.getHours() < 20
        ? new Date(y, (m || 1) - 1, d || 1, 20, 0, 0, 0)
        : new Date(y, (m || 1) - 1, (d || 1) + 1, 20, 0, 0, 0);
    return [
      { id: "15m", label: "15 phút nữa", date: in15 },
      { id: "1h", label: "1 giờ nữa", date: in60 },
      {
        id: "evening",
        label: now.getHours() < 20 ? "Tối nay" : "Tối mai",
        date: eveningTarget,
      },
      { id: "morning", label: "Sáng mai", date: morningTomorrow },
    ];
  }, [baseDayKey]);

  if (!open || !selectedDateKey) return null;

  const targetDate = buildDateTime(selectedDateKey, selectedHour, selectedMinute);
  const formattedSummary = Number.isNaN(targetDate.getTime())
    ? ""
    : new Intl.DateTimeFormat(locale, {
        weekday: "long",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(targetDate);

  const applyPreset = (date: Date) => {
    setSelectedDateKey(toDateKey(date));
    setSelectedHour(date.getHours());
    setSelectedMinute(date.getMinutes());
    setError(null);
  };

  const stepHour = (delta: number) => {
    setSelectedHour((prev) => (prev + delta + 24) % 24);
    setError(null);
  };

  const stepMinute = (delta: number) => {
    setSelectedMinute((prev) => {
      const next = prev + delta;
      if (next >= 60) {
        setSelectedHour((h) => (h + 1) % 24);
        return next % 60;
      }
      if (next < 0) {
        setSelectedHour((h) => (h + 23) % 24);
        return (next + 60) % 60;
      }
      return next;
    });
    setError(null);
  };

  const handleConfirm = async () => {
    const trimmed = body.trim();
    if (!trimmed) {
      setError(translateCurrentUiText("Vui lòng nhập nội dung tin nhắn."));
      return;
    }
    const target = buildDateTime(selectedDateKey, selectedHour, selectedMinute);
    if (Number.isNaN(target.getTime()) || target.getTime() <= Date.now()) {
      setError(translateCurrentUiText("Thời gian hẹn gửi phải lớn hơn hiện tại."));
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const res = await onSubmit({
        body: trimmed,
        scheduledForIso: target.toISOString(),
        isSpoiler: isViewOnce ? false : isSpoiler,
        isSilent,
        isViewOnce,
      });
      if (res.error) setError(res.error);
      else onClose();
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      aria-label={translateCurrentUiText("Hẹn giờ gửi tin nhắn")}
      aria-modal="true"
      className="fixed inset-0 z-[92] flex items-center justify-center bg-black/55 p-3 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-[26.5rem] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
              <Icon className="size-4" name="clock" />
            </span>
            <h2 className="text-sm font-semibold">
              <LocalizedText text={mode === "edit" ? "Sửa tin nhắn hẹn giờ" : "Hẹn giờ gửi tin nhắn"} />
            </h2>
          </div>
          <button
            aria-label={translateCurrentUiText("Đóng")}
            className="grid size-8 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
            onClick={onClose}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div className="space-y-2">
            <textarea
              aria-label={translateCurrentUiText("Nội dung tin nhắn")}
              autoFocus
              className="w-full resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 py-2.5 text-[13.5px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none focus-visible:border-[var(--border-strong)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              maxLength={2000}
              onChange={(event) => setBody(event.target.value)}
              placeholder={translateCurrentUiText("Nội dung hẹn gửi...")}
              rows={3}
              value={body}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                aria-pressed={isSpoiler}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  isSpoiler
                    ? "border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--foreground)]"
                    : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 text-[var(--text-secondary)] hover:text-[var(--foreground)]"
                }`}
                onClick={() => {
                  const next = !isSpoiler;
                  setIsSpoiler(next);
                  if (next) setIsViewOnce(false);
                }}
                type="button"
              >
                <Icon className="size-3 text-[var(--accent)]" name="sparkles" />
                <LocalizedText text="Tin nhắn ẩn" />
              </button>
              <button
                aria-pressed={isViewOnce}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  isViewOnce
                    ? "border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--foreground)]"
                    : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 text-[var(--text-secondary)] hover:text-[var(--foreground)]"
                }`}
                onClick={() => {
                  const next = !isViewOnce;
                  setIsViewOnce(next);
                  if (next) setIsSpoiler(false);
                }}
                type="button"
              >
                <Icon className="size-3 text-[var(--accent)]" name="view-once" />
                <LocalizedText text="Đọc 1 lần" />
              </button>
              <button
                aria-pressed={isSilent}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  isSilent
                    ? "border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--foreground)]"
                    : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 text-[var(--text-secondary)] hover:text-[var(--foreground)]"
                }`}
                onClick={() => setIsSilent((prev) => !prev)}
                type="button"
              >
                <Icon className="size-3 text-[var(--accent)]" name="bell-off" />
                <LocalizedText text="Gửi im lặng" />
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              <LocalizedText text="Chọn nhanh" />
            </p>
            <div className="grid grid-cols-2 gap-2">
              {quickPresets.map((preset) => {
                const presetDateKey = toDateKey(preset.date);
                const isActive =
                  selectedDateKey === presetDateKey &&
                  selectedHour === preset.date.getHours() &&
                  selectedMinute === preset.date.getMinutes();
                return (
                  <button
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors ${
                      isActive
                        ? "border-[var(--accent)] bg-[var(--accent)]/12"
                        : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]/55 hover:bg-[var(--surface-elevated)]"
                    }`}
                    key={preset.id}
                    onClick={() => applyPreset(preset.date)}
                    type="button"
                  >
                    <span className="text-xs font-medium text-[var(--foreground)]">
                      <LocalizedText text={preset.label} />
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-[var(--accent)]">
                      {formatClock(preset.date.getHours(), preset.date.getMinutes())}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                <LocalizedText text="Chọn ngày & giờ" />
              </p>
              <button
                className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--surface-elevated)]"
                onClick={() => {
                  const input = nativeDateRef.current;
                  if (!input) return;
                  if (typeof input.showPicker === "function") {
                    try {
                      input.showPicker();
                      return;
                    } catch {
                      // Fall back to click
                    }
                  }
                  input.click();
                }}
                type="button"
              >
                <LocalizedText text="Ngày khác" />
              </button>
              <input
                aria-label={translateCurrentUiText("Chọn ngày khác")}
                className="sr-only"
                min={baseDayKey}
                onChange={(event) => {
                  if (event.target.value) {
                    setSelectedDateKey(event.target.value);
                    setError(null);
                  }
                }}
                ref={nativeDateRef}
                tabIndex={-1}
                type="date"
                value={selectedDateKey}
              />
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {dayChips.map((chip) => {
                const isSelected = chip.key === selectedDateKey;
                return (
                  <button
                    className={`flex min-w-[4.25rem] shrink-0 flex-col items-center rounded-xl border px-2 py-1.5 transition-colors ${
                      isSelected
                        ? "border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--foreground)]"
                        : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]/45 text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
                    }`}
                    key={chip.key}
                    onClick={() => {
                      setSelectedDateKey(chip.key);
                      setError(null);
                    }}
                    type="button"
                  >
                    <span className="text-[10.5px] font-medium leading-tight">{chip.topLabel}</span>
                    <span className="mt-0.5 font-mono text-[11px] font-semibold">{chip.subLabel}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/50 p-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  aria-label={translateCurrentUiText("Giảm giờ")}
                  className="grid size-7 place-items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-xs font-semibold hover:bg-[var(--surface-hover)]"
                  onClick={() => stepHour(-1)}
                  type="button"
                >
                  −
                </button>
                <input
                  aria-label={translateCurrentUiText("Giờ")}
                  className="w-10 rounded-md bg-[var(--surface-panel)] py-0.5 text-center font-mono text-base font-bold tabular-nums text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  inputMode="numeric"
                  maxLength={2}
                  onBlur={(event) => {
                    const parsed = Number.parseInt(event.currentTarget.value, 10);
                    setSelectedHour(Number.isNaN(parsed) ? 0 : Math.max(0, Math.min(23, parsed)));
                  }}
                  onChange={(event) => {
                    const digits = event.currentTarget.value.replace(/\D/g, "").slice(0, 2);
                    if (!digits) {
                      setSelectedHour(0);
                      return;
                    }
                    const parsed = Number.parseInt(digits, 10);
                    if (!Number.isNaN(parsed)) {
                      setSelectedHour(Math.min(23, parsed));
                      setError(null);
                    }
                  }}
                  type="text"
                  value={String(selectedHour).padStart(2, "0")}
                />
                <button
                  aria-label={translateCurrentUiText("Tăng giờ")}
                  className="grid size-7 place-items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-xs font-semibold hover:bg-[var(--surface-hover)]"
                  onClick={() => stepHour(1)}
                  type="button"
                >
                  +
                </button>
              </div>

              <span className="font-mono text-base font-bold text-[var(--text-secondary)]">:</span>

              <div className="flex items-center gap-1.5">
                <button
                  aria-label={translateCurrentUiText("Giảm phút")}
                  className="grid size-7 place-items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-xs font-semibold hover:bg-[var(--surface-hover)]"
                  onClick={() => stepMinute(-5)}
                  type="button"
                >
                  −
                </button>
                <input
                  aria-label={translateCurrentUiText("Phút")}
                  className="w-10 rounded-md bg-[var(--surface-panel)] py-0.5 text-center font-mono text-base font-bold tabular-nums text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  inputMode="numeric"
                  maxLength={2}
                  onBlur={(event) => {
                    const parsed = Number.parseInt(event.currentTarget.value, 10);
                    setSelectedMinute(Number.isNaN(parsed) ? 0 : Math.max(0, Math.min(59, parsed)));
                  }}
                  onChange={(event) => {
                    const digits = event.currentTarget.value.replace(/\D/g, "").slice(0, 2);
                    if (!digits) {
                      setSelectedMinute(0);
                      return;
                    }
                    const parsed = Number.parseInt(digits, 10);
                    if (!Number.isNaN(parsed)) {
                      setSelectedMinute(Math.min(59, parsed));
                      setError(null);
                    }
                  }}
                  type="text"
                  value={String(selectedMinute).padStart(2, "0")}
                />
                <button
                  aria-label={translateCurrentUiText("Tăng phút")}
                  className="grid size-7 place-items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-xs font-semibold hover:bg-[var(--surface-hover)]"
                  onClick={() => stepMinute(5)}
                  type="button"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[var(--accent)]/10 px-3 py-2 text-center text-xs font-medium text-[var(--foreground)]">
            <span className="text-[var(--text-secondary)]">
              <LocalizedText text="Sẽ gửi lúc:" />{" "}
            </span>
            <span className="font-semibold text-[var(--accent)]">{formattedSummary}</span>
          </div>

          {error ? (
            <p className="text-center text-xs font-medium text-[var(--status-error)]" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-4 py-3">
          <button
            className="rounded-xl px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
            disabled={isBusy}
            onClick={onClose}
            type="button"
          >
            <LocalizedText text="Hủy" />
          </button>
          <button
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-strong)] px-4 py-2 text-xs font-semibold text-[var(--accent-foreground)] transition-all hover:brightness-110 disabled:opacity-50"
            disabled={isBusy}
            onClick={() => void handleConfirm()}
            type="button"
          >
            <Icon className="size-3.5" name="clock" />
            <LocalizedText text={mode === "edit" ? "Lưu lịch gửi" : "Hẹn giờ gửi"} />
          </button>
        </div>
      </div>
    </div>
  );
}
