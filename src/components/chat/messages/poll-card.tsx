"use client";

import { useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { PollSummary } from "@/types/chat";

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
  const [busyOptionId, setBusyOptionId] = useState<string | null>(null);
  const [isClosing, setIsClosing] = useState(false);

  const isClosed = Boolean(poll.closed_at);
  const totalVotesCast = Object.values(poll.counts ?? {}).reduce(
    (sum, value) => sum + (Number.isFinite(value) ? Number(value) : 0),
    0,
  );
  const totalVoters = poll.total_voters ?? 0;
  const myOptionSet = new Set(poll.my_option_ids ?? []);
  const allowAction = !isClosed && !isDisabled && Boolean(currentUserId);

  return (
    <div className="w-[min(18.5rem,78vw)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5 text-[var(--foreground)] shadow-sm sm:w-[320px]">
      <div className="flex items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/15 text-[var(--accent)]">
          <Icon className="size-4" name="poll" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm font-semibold leading-snug text-[var(--foreground)]">
            {poll.question}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
            {totalVoters}{" "}
            <LocalizedText text={totalVoters === 1 ? "người đã bình chọn" : "người đã bình chọn"} />
            {poll.allow_multiple ? ` · ${translateCurrentUiText("Chọn nhiều")}` : ""}
            {poll.is_anonymous ? ` · ${translateCurrentUiText("Ẩn danh")}` : ""}
            {isClosed ? ` · ${translateCurrentUiText("Đã kết thúc")}` : ""}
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

          return (
            <button
              aria-pressed={isSelected}
              className={`relative w-full overflow-hidden rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-default ${
                isSelected
                  ? "border-[var(--accent)] bg-[var(--accent)]/8"
                  : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]/65 hover:bg-[var(--surface-elevated)]"
              }`}
              disabled={!allowAction || isBusy}
              key={option.id}
              onClick={() => {
                if (!allowAction || busyOptionId) return;
                setBusyOptionId(option.id);
                void onVote(poll.id, option.id).finally(() =>
                  setBusyOptionId((cur) => (cur === option.id ? null : cur)),
                );
              }}
              type="button"
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-300 ease-out ${
                  isSelected ? "bg-[var(--accent)]/20" : "bg-[var(--foreground)]/8"
                }`}
                style={{ width: `${percent}%` }}
              />
              <span className="relative z-10 flex items-center justify-between gap-2">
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
                <span className="shrink-0 text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
                  {voteCount}
                  {totalVotesCast > 0 ? ` (${percent}%)` : ""}
                </span>
              </span>
              {optionVoters.length > 0 ? (
                <span className="relative z-10 mt-1.5 flex items-center -space-x-1.5 pl-6">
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
              ) : null}
            </button>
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
