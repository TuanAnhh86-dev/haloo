"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { useAppSettings } from "@/hooks/use-app-settings";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { PollSummary } from "@/types/chat";

function formatPollDeadline(expiresAtIso: string, nowMs: number, language: "vi" | "en") {
  const targetMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(targetMs)) return null;
  const remainingMs = targetMs - nowMs;
  if (remainingMs <= 0) return null;

  const totalMinutes = Math.ceil(remainingMs / 60_000);
  if (totalMinutes < 60) {
    return language === "en" ? `${totalMinutes}m left` : `Còn ${totalMinutes} phút`;
  }
  const totalHours = Math.ceil(remainingMs / 3_600_000);
  if (totalHours < 24) {
    return language === "en" ? `${totalHours}h left` : `Còn ${totalHours} giờ`;
  }
  const totalDays = Math.ceil(remainingMs / 86_400_000);
  if (totalDays <= 7) {
    return language === "en" ? `${totalDays}d left` : `Còn ${totalDays} ngày`;
  }
  const formatted = new Intl.DateTimeFormat(language === "en" ? "en-US" : "vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(targetMs));
  return language === "en" ? `Ends ${formatted}` : `Hết hạn ${formatted}`;
}

export function PollCard({
  poll,
  currentUserId,
  canClose = false,
  isDisabled = false,
  onVote,
  onClosePoll,
}: {
  poll: PollSummary;
  currentUserId: string | null;
  canClose?: boolean;
  isDisabled?: boolean;
  onVote: (pollId: string, optionId: string) => Promise<void>;
  onClosePoll?: (pollId: string) => Promise<void>;
}) {
  const appSettings = useAppSettings();
  const [busyOptionId, setBusyOptionId] = useState<string | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  const [expandedVotersOptionId, setExpandedVotersOptionId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const expiresAtMs = poll.expires_at ? Date.parse(poll.expires_at) : Number.NaN;
  const hasExpiry = Number.isFinite(expiresAtMs);

  useEffect(() => {
    if (!hasExpiry || poll.closed_at) return;
    const initialRemaining = expiresAtMs - Date.now();
    if (initialRemaining <= 0) {
      const id = window.setTimeout(() => setNowMs(Date.now()), 0);
      return () => window.clearTimeout(id);
    }
    const exactTimeout = window.setTimeout(
      () => setNowMs(Date.now()),
      Math.min(initialRemaining + 250, 2_147_483_647),
    );
    const intervalMs = initialRemaining < 3_600_000 ? 15_000 : 60_000;
    const tickId = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => {
      window.clearTimeout(exactTimeout);
      window.clearInterval(tickId);
    };
  }, [expiresAtMs, hasExpiry, poll.closed_at]);

  const isExpired = hasExpiry && nowMs >= expiresAtMs;
  const isClosed = Boolean(poll.closed_at) || isExpired;
  const totalVotesCast = Object.values(poll.counts ?? {}).reduce(
    (sum, value) => sum + (Number.isFinite(value) ? Number(value) : 0),
    0,
  );
  const totalVoters = poll.total_voters ?? 0;
  const myOptionSet = new Set(poll.my_option_ids ?? []);
  const allowAction = !isClosed && !isDisabled && Boolean(currentUserId);
  const deadlineLabel =
    !poll.closed_at && poll.expires_at && !isExpired
      ? formatPollDeadline(poll.expires_at, nowMs, appSettings.language)
      : null;

  return (
    <div className="box-border w-full min-w-0 max-w-[320px] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5 text-[var(--foreground)] shadow-sm">
      <div className="flex items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/15 text-[var(--accent)]">
          <Icon className="size-4" name="poll" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm font-semibold leading-snug text-[var(--foreground)]">
            {poll.question}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--text-secondary)]">
            <span>
              {totalVoters}{" "}
              <LocalizedText text={"người đã bình chọn"} />
            </span>
            {poll.allow_multiple ? <span>· {translateCurrentUiText("Chọn nhiều")}</span> : null}
            {poll.is_anonymous ? <span>· {translateCurrentUiText("Ẩn người bình chọn")}</span> : null}
            {poll.closed_at ? (
              <span>· {translateCurrentUiText("Đã kết thúc")}</span>
            ) : isExpired ? (
              <span className="font-medium text-[var(--status-error)]">· {translateCurrentUiText("Đã hết hạn")}</span>
            ) : deadlineLabel ? (
              <span className="inline-flex items-center gap-0.5 text-[var(--accent)]">
                · <Icon className="size-3 shrink-0" name="clock" /> {deadlineLabel}
              </span>
            ) : null}
          </p>
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {poll.options.map((option) => {
          const voteCount = Number(poll.counts?.[option.id] ?? 0);
          const percent = totalVotesCast > 0 ? Math.round((voteCount / totalVotesCast) * 100) : 0;
          const isSelected = myOptionSet.has(option.id);
          const optionVoters = !poll.is_anonymous ? poll.voters?.[option.id] ?? [] : [];
          const isBusy = busyOptionId === option.id;
          const isVoterListOpen = !poll.is_anonymous && expandedVotersOptionId === option.id && optionVoters.length > 0;

          return (
            <div
              className={`relative w-full overflow-hidden rounded-xl border text-left transition-colors ${
                isSelected
                  ? "border-[var(--accent)] bg-[var(--accent)]/8"
                  : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]/65 hover:bg-[var(--surface-elevated)]"
              }`}
              key={option.id}
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-300 ease-out ${
                  isSelected ? "bg-[var(--accent)]/20" : "bg-[var(--foreground)]/8"
                }`}
                style={{ width: `${percent}%` }}
              />
              <button
                aria-pressed={isSelected}
                className="relative z-10 flex min-w-0 w-full items-center justify-between gap-2 px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] disabled:cursor-default sm:px-3"
                disabled={!allowAction || isBusy}
                onClick={() => {
                  if (!allowAction || busyOptionId) return;
                  setBusyOptionId(option.id);
                  void onVote(poll.id, option.id).finally(() =>
                    setBusyOptionId((cur) => (cur === option.id ? null : cur)),
                  );
                }}
                type="button"
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className={`grid size-4 shrink-0 place-items-center rounded-full border text-[10px] ${
                      isSelected
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                        : "border-[var(--border-strong)] bg-transparent"
                    }`}
                  >
                    {isSelected ? <Icon className="size-2.5" name="check" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--foreground)] sm:text-[13px]">
                    {option.text}
                  </span>
                </span>
                <span className="max-w-[42%] shrink text-right text-[11px] font-semibold tabular-nums text-[var(--text-secondary)] sm:text-xs">
                  {voteCount}
                  {totalVotesCast > 0 ? ` (${percent}%)` : ""}
                </span>
              </button>
              {optionVoters.length > 0 ? (
                <div className="relative z-10 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]/50 px-3 py-1.5 pl-9">
                  <span className="flex items-center -space-x-1.5">
                    {optionVoters.slice(0, 5).map((voter) => (
                      <ProfileAvatar
                        className="size-4 text-[7px] ring-1 ring-[var(--surface-panel)]"
                        key={voter.id}
                        profile={{
                          id: voter.id,
                          username: null,
                          display_name: voter.display_name,
                          avatar_url: voter.avatar_url,
                        }}
                      />
                    ))}
                    {optionVoters.length > 5 ? (
                      <span className="pl-2 text-[10px] text-[var(--text-secondary)]">
                        +{optionVoters.length - 5}
                      </span>
                    ) : null}
                  </span>
                  <button
                    className="rounded px-1 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    onClick={() =>
                      setExpandedVotersOptionId((cur) => (cur === option.id ? null : option.id))
                    }
                    type="button"
                  >
                    {translateCurrentUiText(isVoterListOpen ? "Thu gọn" : "Xem")}
                  </button>
                </div>
              ) : null}
              {isVoterListOpen ? (
                <div className="relative z-10 border-t border-[var(--border-subtle)]/60 bg-[var(--surface-panel)]/70 px-3 py-2 text-[11px] text-[var(--foreground)]">
                  <div className="flex flex-wrap gap-1.5">
                    {optionVoters.map((voter) => (
                      <span
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2 py-0.5"
                        key={voter.id}
                      >
                        <ProfileAvatar
                          className="size-3.5 text-[6px]"
                          profile={{
                            id: voter.id,
                            username: null,
                            display_name: voter.display_name,
                            avatar_url: voter.avatar_url,
                          }}
                        />
                        <span className="max-w-[120px] truncate">{voter.display_name}</span>
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {canClose && !isClosed && onClosePoll ? (
        <div className="mt-2.5 flex justify-end">
          <button
            className="rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
            disabled={isClosing}
            onClick={() => {
              if (isClosing) return;
              setIsClosing(true);
              void onClosePoll(poll.id).finally(() => setIsClosing(false));
            }}
            type="button"
          >
            {isClosing ? translateCurrentUiText("Đang đóng…") : translateCurrentUiText("Kết thúc bình chọn")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
