import { createContext, useContext } from "react";
import type { CallMedia } from "@/lib/call/call-types";
import type { Conversation, UserProfile } from "@/types/chat";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";

export type StartInAppCallInput = {
  client?: SupabaseBrowserClient | null;
  conversationId: string;
  isGroup: boolean;
  currentUserId: string;
  currentUserProfile?: UserProfile | null;
  participant: UserProfile;
  members?: UserProfile[];
  callType: CallMedia;
  media?: CallMedia;
};

export type SyncedCallChatState = {
  currentUserId: string | null;
  currentProfile: UserProfile | null;
  conversations: Conversation[];
};

type CallContextValue = {
  startCall: (input: StartInAppCallInput) => Promise<void>;
  isInCall: boolean;
  activeCallConversationId: string | null;
  syncChatCallState: (state: SyncedCallChatState) => void;
};

const HalooCallContext = createContext<CallContextValue | null>(null);

let activeInAppLauncher: ((input: StartInAppCallInput) => Promise<void>) | null = null;

export function registerInAppCallLauncher(
  launcher: ((input: StartInAppCallInput) => Promise<void>) | null,
) {
  activeInAppLauncher = launcher;
}

export function getInAppCallLauncher() {
  return activeInAppLauncher;
}

export function useOptionalHalooCall(): CallContextValue | null {
  return useContext(HalooCallContext);
}

export { HalooCallContext };
