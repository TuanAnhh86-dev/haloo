"use client";

import { useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/chat/shared/chat-icons";
import { useAppSettings } from "@/hooks/use-app-settings";
import { useOptionalHalooCall } from "@/lib/call/call-context";
import { startHalooCall, type CallMedia } from "@/lib/chat/call-launcher";
import { createClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export function ConversationCall({
  conversationId,
  isGroup,
  currentUserId,
  currentUserProfile,
  participant,
  members = [],
}: {
  conversationId: string;
  isGroup: boolean;
  currentUserId: string;
  currentUserProfile?: UserProfile | null;
  participant: UserProfile;
  members?: UserProfile[];
}) {
  const router = useRouter();
  useAppSettings();
  const client = useMemo(() => createClient(), []);
  const callContext = useOptionalHalooCall();

  const startCall = useCallback(
    (callType: CallMedia) => {
      if (callContext) {
        return callContext.startCall({
          client,
          conversationId,
          isGroup,
          currentUserId,
          currentUserProfile,
          participant,
          members,
          callType,
          media: callType,
        });
      }
      return startHalooCall({
        client,
        router,
        conversationId,
        isGroup,
        currentUserId,
        currentUserProfile,
        participant,
        members,
        callType,
        media: callType,
      });
    },
    [
      callContext,
      client,
      conversationId,
      currentUserId,
      currentUserProfile,
      isGroup,
      members,
      participant,
      router,
    ],
  );

  return (
    <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
      <button
        aria-label={translateCurrentUiText("Bắt đầu gọi thoại")}
        className="chat-header-icon-btn relative grid shrink-0 place-items-center rounded-full text-[var(--call-phone)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        data-tooltip={translateCurrentUiText("Bắt đầu gọi thoại")}
        data-tooltip-pos="bottom"
        onClick={() => void startCall("audio")}
        type="button"
      >
        <Icon className="chat-header-icon-svg [stroke-width:1.9]" name="phone" />
      </button>
      <button
        aria-label={translateCurrentUiText("Bắt đầu gọi video")}
        className="chat-header-icon-btn relative grid shrink-0 place-items-center rounded-full text-[var(--call-video)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        data-tooltip={translateCurrentUiText("Bắt đầu gọi video")}
        data-tooltip-pos="bottom"
        onClick={() => void startCall("video")}
        type="button"
      >
        <Icon className="chat-header-icon-svg [stroke-width:1.9]" name="video" />
      </button>
    </div>
  );
}
