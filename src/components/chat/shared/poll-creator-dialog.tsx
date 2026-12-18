"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

const MAX_POLL_OPTIONS = 10;

export function PollCreatorDialog({
  isOpen,
  onClose,
  onSubmit,
}: {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    question: string;
    options: string[];
    allowMultiple: boolean;
    isAnonymous: boolean;
  }) => Promise<void>;
}) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [allowMultiple, setAllowMultiple] = useState(true);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetState = useCallback(() => {
    setQuestion("");
    setOptions(["", ""]);
    setAllowMultiple(true);
    setIsAnonymous(false);
    setError(null);
  }, []);

  const handleCloseAfterFinish = useCallback(() => {
    resetState();
    onClose();
  }, [onClose, resetState]);

  const { isClosing, closeWithAnimation: handleClose } = useAnimatedClose(handleCloseAfterFinish, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSubmitting) {
        handleClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleClose, isOpen, isSubmitting]);

  if (!isOpen) return null;

  const trimmedQuestion = question.trim();
  const validOptions = options.map((opt) => opt.trim()).filter(Boolean);
  const canSubmit = trimmedQuestion.length > 0 && validOptions.length >= 2 && !isSubmitting;

  async function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        question: trimmedQuestion,
        options: validOptions,
        allowMultiple,
        isAnonymous,
      });
      handleClose();
    } catch (caught) {
      setError(describeSupabaseError(caught));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      className="motion-overlay fixed inset-0 z-[105] flex items-center justify-center bg-[var(--overlay-backdrop)] p-3 backdrop-blur-sm sm:p-5"
      data-motion-closing={isClosing || undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          handleClose();
        }
      }}
      role="presentation"
    >
      <section
        aria-labelledby="create-poll-title"
        aria-modal="true"
        className="flex max-h-[min(90dvh,640px)] w-full max-w-[440px] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-[var(--shadow-card)]"
        data-motion-closing={isClosing || undefined}
        role="dialog"
      >
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-[var(--accent)]/15 text-[var(--accent)]">
              <Icon className="size-4" name="poll" />
            </span>
            <h2 className="text-base font-semibold text-[var(--foreground)]" id="create-poll-title">
              <LocalizedText text={"Tạo cuộc bình chọn"} />
            </h2>
          </div>
          <button
            aria-label={translateCurrentUiText("Đóng")}
            className="grid size-9 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            disabled={isSubmitting}
            onClick={handleClose}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </header>

        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => void handleFormSubmit(e)}>
          <div className="chat-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]" htmlFor="poll-question-input">
                <LocalizedText text={"Câu hỏi bình chọn"} />
              </label>
              <input
                autoFocus
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3.5 py-2.5 text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--text-muted)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                id="poll-question-input"
                maxLength={200}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={translateCurrentUiText("Đặt câu hỏi cho nhóm...")}
                value={question}
              />
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">
                <LocalizedText text={"Các lựa chọn"} />
              </p>
              <div className="space-y-2">
                {options.map((value, idx) => (
                  <div className="flex items-center gap-2" key={idx}>
                    <input
                      aria-label={`${translateCurrentUiText("Lựa chọn")} ${idx + 1}`}
                      className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3.5 py-2 text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--text-muted)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                      maxLength={120}
                      onChange={(e) => {
                        const next = [...options];
                        next[idx] = e.target.value;
                        setOptions(next);
                      }}
                      placeholder={`${translateCurrentUiText("Lựa chọn")} ${idx + 1}`}
                      value={value}
                    />
                    {options.length > 2 ? (
                      <button
                        aria-label={translateCurrentUiText("Xóa lựa chọn")}
                        className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--status-error)]"
                        onClick={() => setOptions((cur) => cur.filter((_, i) => i !== idx))}
                        type="button"
                      >
                        <Icon className="size-4" name="close" />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
              {options.length < MAX_POLL_OPTIONS ? (
                <button
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  onClick={() => setOptions((cur) => [...cur, ""])}
                  type="button"
                >
                  <Icon className="size-3.5" name="plus" />
                  <LocalizedText text={"Thêm lựa chọn"} />
                </button>
              ) : null}
            </div>

            <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-2 py-1.5 hover:bg-[var(--surface-elevated)]/60">
                <span className="text-sm text-[var(--foreground)]">
                  <LocalizedText text={"Cho phép chọn nhiều phương án"} />
                </span>
                <input
                  checked={allowMultiple}
                  className="size-4 accent-[var(--accent)]"
                  onChange={(e) => setAllowMultiple(e.target.checked)}
                  type="checkbox"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-2 py-1.5 hover:bg-[var(--surface-elevated)]/60">
                <span className="text-sm text-[var(--foreground)]">
                  <LocalizedText text={"Bình chọn ẩn danh"} />
                </span>
                <input
                  checked={isAnonymous}
                  className="size-4 accent-[var(--accent)]"
                  onChange={(e) => setIsAnonymous(e.target.checked)}
                  type="checkbox"
                />
              </label>
            </div>
          </div>

          {error ? (
            <p className="border-t border-[var(--border-subtle)] bg-[var(--status-error)]/10 px-5 py-2 text-xs text-[var(--status-error)]" role="alert">
              {error}
            </p>
          ) : null}

          <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
            <button
              className="min-h-9 rounded-xl bg-[var(--surface-elevated)] px-4 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
              disabled={isSubmitting}
              onClick={handleClose}
              type="button"
            >
              <LocalizedText text={"Hủy"} />
            </button>
            <button
              className="min-h-9 rounded-xl bg-[var(--accent-strong)] px-4 text-sm font-semibold text-[var(--accent-foreground)] transition-opacity hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!canSubmit}
              type="submit"
            >
              {isSubmitting ? translateCurrentUiText("Đang tạo…") : translateCurrentUiText("Tạo bình chọn")}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
