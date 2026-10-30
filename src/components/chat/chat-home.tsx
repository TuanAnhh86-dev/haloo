"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { BrandMark } from "@/components/brand/brand-mark";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseConfig, SUPABASE_CONFIG_ERROR } from "@/lib/supabase/config";

type IconName =
  | "chat"
  | "search"
  | "compose"
  | "plus"
  | "mic"
  | "image"
  | "sticker"
  | "smile"
  | "send"
  | "copy"
  | "back";

type Conversation = {
  id: string;
  participant: UserProfile;
  lastMessage: string;
  lastMessageAt: string | null;
};

type ChatMessage = {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  client_message_id: string | null;
  body: string;
  created_at: string;
  local_send_state?: "sending" | "failed";
};

type MessageCursor = Pick<ChatMessage, "created_at" | "id">;

const MESSAGE_PAGE_SIZE = 50;
const COMPOSER_EMOJIS = [
  "😀", "😃", "😄", "😁", "😊", "😍", "🥰", "😘", "😂", "🤣", "😉", "😎",
  "😭", "🥹", "😅", "🤔", "👍", "👎", "👏", "🙏", "❤️", "🎉", "🔥", "✨",
];

function readMonotonicTime() {
  return performance.now();
}

function readWallClockTime() {
  return Date.now();
}

function describeSupabaseError(error: unknown) {
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    const fields = ["code", "message", "details", "hint"] as const;
    const description = fields
      .filter((field) => typeof value[field] === "string" && value[field] !== "")
      .map((field) => `${field}=${value[field]}`)
      .join(" | ");
    if (description) return description;
  }

  return error instanceof Error ? error.message : String(error);
}

type RealtimeStatus = "idle" | "connecting" | "connected" | "error";

type SupabaseBrowserClient = NonNullable<ReturnType<typeof createClient>>;

type UserProfile = {
  id: string;
  username: string | null;
  display_name: string;
  avatar_url: string | null;
};

const messageTimeFormatter = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit",
  minute: "2-digit",
});

const icons: Record<IconName, ReactNode> = {
  chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
  compose: <><path d="M13 5H5v14h14v-8" /><path d="m11 13 8.5-8.5a2.1 2.1 0 0 1 3 3L14 16l-4 1 1-4Z" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9" r="1.5" /><path d="m21 15-5-5L5 20" /></>,
  sticker: <><rect x="3" y="3" width="18" height="18" rx="5" /><path d="M14 21v-5a2 2 0 0 1 2-2h5M8 10h.01M12 10h.01" /></>,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8 14s1.3 2 4 2 4-2 4-2M9 9h.01M15 9h.01" /></>,
  send: <><path d="m21 3-7.2 18-3.8-7-7-3.8L21 3Z" /><path d="M10 14 21 3" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
  back: <><path d="m15 18-6-6 6-6" /><path d="M9 12h11" /></>,
};

function sortMessages(messages: ChatMessage[]) {
  return [...messages].sort(
    (first, second) =>
      first.created_at.localeCompare(second.created_at) || first.id.localeCompare(second.id),
  );
}

function formatMessageTime(value: string) {
  return messageTimeFormatter.format(new Date(value));
}

function getLocalDateKey(value: string | Date) {
  const date = typeof value === "string" ? new Date(value) : value;
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function formatConversationTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const today = new Date();
  if (getLocalDateKey(date) === getLocalDateKey(today)) return formatMessageTime(value);

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (getLocalDateKey(date) === getLocalDateKey(yesterday)) return "Hôm qua";

  if (today.getTime() - date.getTime() < 6 * 24 * 60 * 60 * 1000) {
    return date.toLocaleDateString("vi-VN", { weekday: "short" });
  }

  return date.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
}

function shouldKeepConversationPreview(conversation: Conversation, message: ChatMessage) {
  if (!conversation.lastMessageAt) return false;
  const existingTimestamp = Date.parse(conversation.lastMessageAt);
  const incomingTimestamp = Date.parse(message.created_at);
  return (
    existingTimestamp > incomingTimestamp ||
    (existingTimestamp === incomingTimestamp && conversation.lastMessage === message.body)
  );
}

function formatMessageDate(value: string) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  if (getLocalDateKey(date) === getLocalDateKey(today)) return "Hôm nay";
  if (getLocalDateKey(date) === getLocalDateKey(yesterday)) return "Hôm qua";

  return date.toLocaleDateString("vi-VN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function mergeConversationMessages(
  current: ChatMessage[],
  incoming: ChatMessage[],
  conversationId: string,
) {
  const byIdentity = new Map<string, ChatMessage>();

  for (const message of current) {
    if (message.conversation_id === conversationId) {
      byIdentity.set(
        message.client_message_id
          ? `client:${message.client_message_id}`
          : `server:${message.id}`,
        message,
      );
    }
  }
  for (const message of incoming) {
    if (message.conversation_id === conversationId) {
      byIdentity.set(
        message.client_message_id
          ? `client:${message.client_message_id}`
          : `server:${message.id}`,
        message,
      );
    }
  }

  const merged = sortMessages([...byIdentity.values()]);
  const isUnchanged =
    current.length === merged.length &&
    current.every((message, index) => {
      const nextMessage = merged[index];
      return (
        message.id === nextMessage.id &&
        message.conversation_id === nextMessage.conversation_id &&
        message.sender_id === nextMessage.sender_id &&
        message.client_message_id === nextMessage.client_message_id &&
        message.body === nextMessage.body &&
        message.created_at === nextMessage.created_at &&
        message.local_send_state === nextMessage.local_send_state
      );
    });

  return isUnchanged ? current : merged;
}

function mergeIds(current: Set<string>, incoming: string[]) {
  const additions = incoming.filter((id) => !current.has(id));
  if (additions.length === 0) return current;
  return new Set([...current, ...additions]);
}

async function fetchRecentMessages(
  supabase: SupabaseBrowserClient,
  conversationId: string,
) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_id, client_message_id, body, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);

  return {
    messages: error ? [] : sortMessages((data ?? []) as ChatMessage[]),
    hasMore: !error && (data ?? []).length === MESSAGE_PAGE_SIZE,
    error,
  };
}

async function fetchOlderMessages(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  cursor: MessageCursor,
) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_id, client_message_id, body, created_at")
    .eq("conversation_id", conversationId)
    .or(
      `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);

  return {
    messages: error ? [] : sortMessages((data ?? []) as ChatMessage[]),
    hasMore: !error && (data ?? []).length === MESSAGE_PAGE_SIZE,
    error,
  };
}

async function fetchMessagesAfter(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  cursor: MessageCursor,
) {
  const messages: ChatMessage[] = [];
  let nextCursor = cursor;

  while (true) {
    const { data, error } = await supabase
      .from("messages")
      .select("id, conversation_id, sender_id, client_message_id, body, created_at")
      .eq("conversation_id", conversationId)
      .or(
        `created_at.gt.${nextCursor.created_at},and(created_at.eq.${nextCursor.created_at},id.gt.${nextCursor.id})`,
      )
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(MESSAGE_PAGE_SIZE);

    if (error) return { messages: [], error };

    const page = (data ?? []) as ChatMessage[];
    messages.push(...page);
    if (page.length < MESSAGE_PAGE_SIZE) break;
    nextCursor = page[page.length - 1];
  }

  return { messages, error: null };
}

async function fetchDeliveredMessageIds(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  currentUserId: string,
  messageIds: string[],
) {
  if (messageIds.length === 0) return { messageIds: [], error: null };

  const chunks: string[][] = [];
  for (let index = 0; index < messageIds.length; index += MESSAGE_PAGE_SIZE) {
    chunks.push(messageIds.slice(index, index + MESSAGE_PAGE_SIZE));
  }
  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from("message_receipts")
        .select("message_id")
        .eq("conversation_id", conversationId)
        .neq("user_id", currentUserId)
        .in("message_id", chunk),
    ),
  );
  const error = results.find((result) => result.error)?.error ?? null;

  return {
    messageIds: error
      ? []
      : results.flatMap((result) =>
          (result.data ?? []).map((receipt) => receipt.message_id as string),
        ),
    error,
  };
}

async function fetchRecipientReadAt(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  recipientId: string,
) {
  const { data, error } = await supabase
    .from("conversation_members")
    .select("last_read_at")
    .eq("conversation_id", conversationId)
    .eq("user_id", recipientId)
    .maybeSingle();

  return {
    lastReadAt: error ? null : (data?.last_read_at as string | null | undefined) ?? null,
    error,
  };
}

async function markConversationRead(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  userId: string,
  readAt: string,
) {
  try {
    const { error } = await supabase
      .from("conversation_members")
      .update({ last_read_at: readAt })
      .eq("conversation_id", conversationId)
      .eq("user_id", userId);

    if (error && process.env.NODE_ENV === "development") {
      console.error(`[chat] failed to update read marker: ${describeSupabaseError(error)}`);
    }
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      console.error(`[chat] failed to update read marker: ${describeSupabaseError(error)}`);
    }
  }
}

async function markMessagesDelivered(
  supabase: SupabaseBrowserClient,
  messages: ChatMessage[],
  conversationId: string,
  currentUserId: string,
) {
  const messageIds = messages
    .filter((message) => message.sender_id && message.sender_id !== currentUserId)
    .map((message) => message.id);

  if (messageIds.length === 0) return;

  try {
    const candidateReceipts = messageIds.map((messageId) => ({
      message_id: messageId,
      conversation_id: conversationId,
      user_id: currentUserId,
    }));

    // A live INSERT normally contains one new message. Try the immutable
    // receipt directly and treat a concurrent duplicate as already delivered.
    if (candidateReceipts.length === 1) {
      const { error } = await supabase.from("message_receipts").insert(candidateReceipts);
      if (error && error.code !== "23505" && process.env.NODE_ENV === "development") {
        console.error(
          `[chat] failed to mark message delivered: ${describeSupabaseError(error)}`,
        );
      }
      return;
    }

    // Receipts are immutable. Read existing ones first, then INSERT only the
    // missing rows so PostgREST does not need to run an UPSERT/UPDATE path.
    const { data: existingReceipts, error: lookupError } = await supabase
      .from("message_receipts")
      .select("message_id")
      .eq("conversation_id", conversationId)
      .eq("user_id", currentUserId)
      .in("message_id", messageIds);

    if (lookupError) {
      if (process.env.NODE_ENV === "development") {
        console.error(
          `[chat] failed to check delivery receipts: ${describeSupabaseError(lookupError)}`,
        );
      }
      return;
    }

    const existingIds = new Set((existingReceipts ?? []).map((receipt) => receipt.message_id));
    const receipts = candidateReceipts
      .filter((receipt) => !existingIds.has(receipt.message_id));

    if (receipts.length === 0) return;

    const { error } = await supabase.from("message_receipts").insert(receipts);

    if (error?.code === "23505") {
      // A concurrent tab can win the lookup/insert race. Retry individually
      // so one duplicate cannot roll back other receipts in this batch.
      for (const receipt of receipts) {
        const { error: retryError } = await supabase
          .from("message_receipts")
          .insert(receipt);
        if (retryError && retryError.code !== "23505" && process.env.NODE_ENV === "development") {
          console.error(
            `[chat] failed to mark message delivered: ${describeSupabaseError(retryError)}`,
          );
        }
      }
    } else if (error && process.env.NODE_ENV === "development") {
      console.error(
        `[chat] failed to mark messages delivered: ${describeSupabaseError(error)}`,
      );
    }
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      console.error(
        `[chat] failed to mark messages delivered: ${describeSupabaseError(error)}`,
      );
    }
  }
}

function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
    >
      {icons[name]}
    </svg>
  );
}

function MessageDeliveryIcon({ delivered }: { delivered: boolean }) {
  return (
    <svg
      aria-label={delivered ? "Đã nhận" : "Đã gửi"}
      className="size-[19px] shrink-0 text-white"
      fill="none"
      role="img"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 23 16"
    >
      {delivered ? (
        <path d="m1 8 4.3 4.3L14 3m-6 5 4.3 4.3L21 3" />
      ) : (
        <path d="m3 8 4.3 4.3L16 3" />
      )}
    </svg>
  );
}

function areMessagesInSameGroup(first: ChatMessage, second: ChatMessage) {
  return (
    first.sender_id === second.sender_id &&
    getLocalDateKey(first.created_at) === getLocalDateKey(second.created_at) &&
    Date.parse(second.created_at) - Date.parse(first.created_at) < 60 * 60 * 1000
  );
}

function shouldShowMessageTime(messages: ChatMessage[], index: number) {
  const nextMessage = messages[index + 1];
  return !nextMessage || !areMessagesInSameGroup(messages[index], nextMessage);
}

function scrollElementToLatest(element: HTMLDivElement | null) {
  if (!element) return;
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
  element.scrollIntoView({ behavior, block: "end" });
}

function ProfileAvatar({
  profile,
  className,
}: {
  profile: UserProfile;
  className: string;
}) {
  const initial = profile.display_name.trim().charAt(0).toLocaleUpperCase("vi") || "H";

  return (
    <span className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--avatar-fallback)] font-semibold text-white ${className}`}>
      {profile.avatar_url ? (
        // User avatars may come from Supabase Storage or another host; load them directly.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt=""
          className="absolute inset-0 size-full object-cover"
          loading="lazy"
          referrerPolicy="no-referrer"
          src={profile.avatar_url}
        />
      ) : (
        initial
      )}
    </span>
  );
}

async function loadDirectConversations(
  supabase: SupabaseBrowserClient,
  currentUserId: string,
): Promise<{ conversations: Conversation[]; error: boolean }> {
  const { data: memberships, error: membershipError } = await supabase
    .from("conversation_members")
    .select("conversation_id")
    .eq("user_id", currentUserId);

  if (membershipError) return { conversations: [], error: true };

  const conversationIds = [...new Set((memberships ?? []).map((row) => row.conversation_id))];
  if (conversationIds.length === 0) return { conversations: [], error: false };

  const [conversationResult, memberResult] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, last_message_at")
      .eq("kind", "direct")
      .in("id", conversationIds),
    supabase
      .from("conversation_members")
      .select("conversation_id, user_id")
      .in("conversation_id", conversationIds)
      .neq("user_id", currentUserId),
  ]);

  if (conversationResult.error || memberResult.error) {
    return { conversations: [], error: true };
  }

  const rows = conversationResult.data ?? [];
  const counterpartByConversation = new Map<string, string>();
  for (const member of memberResult.data ?? []) {
    counterpartByConversation.set(member.conversation_id, member.user_id);
  }

  const counterpartIds = [...new Set(counterpartByConversation.values())];
  if (rows.length === 0 || counterpartIds.length === 0) {
    return { conversations: [], error: false };
  }

  const { data: profiles, error: profileQueryError } = await supabase
    .from("profiles")
    .select("id, username, display_name, avatar_url")
    .in("id", counterpartIds);

  if (profileQueryError) return { conversations: [], error: true };

  const profileById = new Map(
    (profiles ?? []).map((profile) => [profile.id, profile as UserProfile]),
  );
  const conversations = rows.flatMap((row) => {
    const participantId = counterpartByConversation.get(row.id);
    const participant = participantId ? profileById.get(participantId) : undefined;
    if (!participant) return [];

    return [{
      id: row.id,
      participant,
      lastMessage: row.last_message_at ? "Mở để xem tin nhắn" : "Chưa có tin nhắn",
      lastMessageAt: row.last_message_at,
    }];
  });

  conversations.sort((a, b) => {
    const aTime = a.lastMessageAt ?? "";
    const bTime = b.lastMessageAt ?? "";
    return bTime.localeCompare(aTime);
  });

  return { conversations, error: false };
}

export function ChatHome() {
  const supabaseConfigured = Boolean(getSupabaseConfig());
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentProfile, setCurrentProfile] = useState<UserProfile | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(supabaseConfigured);
  const [profileError, setProfileError] = useState<string | null>(
    supabaseConfigured ? null : SUPABASE_CONFIG_ERROR,
  );
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [isLoadingConversations, setIsLoadingConversations] = useState(supabaseConfigured);
  const [conversationListError, setConversationListError] = useState<string | null>(
    supabaseConfigured ? null : SUPABASE_CONFIG_ERROR,
  );
  const [conversationReloadAttempt, setConversationReloadAttempt] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isThreadOpen, setIsThreadOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeMessageActionsId, setActiveMessageActionsId] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [isMessageLoadError, setIsMessageLoadError] = useState(false);
  const [messageReloadAttempt, setMessageReloadAttempt] = useState(0);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [olderMessagesError, setOlderMessagesError] = useState<string | null>(null);
  const [deliveredMessageIds, setDeliveredMessageIds] = useState<Set<string>>(() => new Set());
  const [recipientLastReadAt, setRecipientLastReadAt] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);
  const [isAttachmentMenuOpen, setIsAttachmentMenuOpen] = useState(false);
  const [pendingSendCount, setPendingSendCount] = useState(0);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>("idle");
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [openingUserId, setOpeningUserId] = useState<string | null>(null);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const shouldScrollToLatestRef = useRef(true);
  const pendingScrollRestoreRef = useRef<number | null>(null);
  const pendingPrependScrollRestoreRef = useRef<{ scrollTop: number; scrollHeight: number } | null>(null);
  const conversationScrollPositionsRef = useRef(
    new Map<string, { scrollTop: number; isNearBottom: boolean }>(),
  );
  const copyFeedbackTimeoutRef = useRef<number | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const loadedMessagesRef = useRef<ChatMessage[] | null>(null);
  const pendingMessagesRef = useRef(new Map<string, ChatMessage[]>());
  const sendQueuesRef = useRef(new Map<string, Promise<void>>());
  const queuedSendIdsRef = useRef(new Set<string>());
  const optimisticTimestampRef = useRef(0);
  const loadingOlderRef = useRef(false);
  const syncRecentMessagesRef = useRef<(() => Promise<void>) | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const activeConversation =
    conversations.find((conversation) => conversation.id === activeId) ?? null;
  const activeRecipientId = activeConversation?.participant.id ?? null;
  const normalizedSearch = search.trim();

  const savePendingMessage = useCallback((message: ChatMessage) => {
    const conversationMessages = pendingMessagesRef.current.get(message.conversation_id) ?? [];
    const nextMessages = conversationMessages.filter(
      (item) => item.client_message_id !== message.client_message_id,
    );
    nextMessages.push(message);
    pendingMessagesRef.current.set(
      message.conversation_id,
      sortMessages(nextMessages),
    );
    if (activeIdRef.current === message.conversation_id) {
      setMessages((current) =>
        mergeConversationMessages(current, [message], message.conversation_id),
      );
    }
  }, []);

  const removePendingMessage = useCallback((conversationId: string, clientMessageId: string) => {
    const conversationMessages = pendingMessagesRef.current.get(conversationId) ?? [];
    const nextMessages = conversationMessages.filter(
      (message) => message.client_message_id !== clientMessageId,
    );
    if (nextMessages.length === 0) pendingMessagesRef.current.delete(conversationId);
    else pendingMessagesRef.current.set(conversationId, nextMessages);
  }, []);

  const reconcilePendingMessages = useCallback((conversationId: string, confirmedMessages: ChatMessage[]) => {
    for (const message of confirmedMessages) {
      if (message.client_message_id) {
        removePendingMessage(conversationId, message.client_message_id);
      }
    }
  }, [removePendingMessage]);

  useEffect(() => {
    const maybeClient = createClient();
    if (!maybeClient) return;
    const client: SupabaseBrowserClient = maybeClient;

    let isActive = true;

    async function loadCurrentProfile() {
      const {
        data: { user },
        error: userError,
      } = await client.auth.getUser();

      if (!isActive) return;
      if (userError || !user) {
        const authError = "Không tải được tài khoản. Hãy đăng nhập lại.";
        setProfileError(authError);
        setConversationListError(authError);
        setIsLoadingProfile(false);
        setIsLoadingConversations(false);
        return;
      }

      setCurrentUserId(user.id);
      const { data, error } = await client
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .eq("id", user.id)
        .maybeSingle();

      if (!isActive) return;
      if (error) {
        setProfileError("Không tải được hồ sơ. Kiểm tra migration và quyền truy cập profiles.");
        setIsLoadingProfile(false);
        return;
      }

      if (data) {
        setCurrentProfile(data as UserProfile);
        setProfileError(null);
        setIsLoadingProfile(false);
        return;
      }

      const metadataName = user.user_metadata?.display_name;
      setCurrentProfile({
        id: user.id,
        username: null,
        display_name:
          typeof metadataName === "string" && metadataName.trim()
            ? metadataName.trim()
            : "Người dùng",
        avatar_url: null,
      });
      setProfileError("Chưa tìm thấy hồ sơ trong database. Hãy kiểm tra migration tạo profiles.");
      setIsLoadingProfile(false);
    }

    void loadCurrentProfile();
    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    if (!currentUserId) return;

    let isActive = true;
    const userId = currentUserId;
    const client = createClient();
    if (!client) return;

    const channel = client
      .channel(`inbox-delivery:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
        },
        (payload) => {
          if (!isActive) return;

          const row = payload.new as Record<string, unknown>;
          if (
            typeof row.id !== "string" ||
            typeof row.conversation_id !== "string" ||
            row.sender_id === userId ||
            (row.sender_id !== null && typeof row.sender_id !== "string") ||
            typeof row.body !== "string" ||
            typeof row.created_at !== "string" ||
            (row.client_message_id !== null && typeof row.client_message_id !== "string")
          ) {
            return;
          }

          const incomingMessage: ChatMessage = {
            id: row.id,
            conversation_id: row.conversation_id,
            sender_id: row.sender_id as string | null,
            client_message_id:
              typeof row.client_message_id === "string" ? row.client_message_id : null,
            body: row.body,
            created_at: row.created_at,
          };

          void markMessagesDelivered(
            client,
            [incomingMessage],
            incomingMessage.conversation_id,
            userId,
          );
          setConversations((current) => {
            const existing = current.find(
              (conversation) => conversation.id === incomingMessage.conversation_id,
            );
            if (!existing) return current;
            if (shouldKeepConversationPreview(existing, incomingMessage)) return current;

            return [
              {
                ...existing,
                lastMessage: incomingMessage.body,
                lastMessageAt: incomingMessage.created_at,
              },
              ...current.filter(
                (conversation) => conversation.id !== incomingMessage.conversation_id,
              ),
            ];
          });
        },
      )
      .subscribe();

    return () => {
      isActive = false;
      void client.removeChannel(channel);
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;

    const client = createClient();
    if (!client) return;

    let isActive = true;

    void loadDirectConversations(client, currentUserId).then((result) => {
      if (!isActive) return;
      setConversations((current) => {
        const merged = new Map(result.conversations.map((conversation) => [conversation.id, conversation]));
        for (const conversation of current) {
          if (!merged.has(conversation.id)) merged.set(conversation.id, conversation);
        }
        return [...merged.values()];
      });
      setConversationListError(
        result.error
          ? "Không tải được danh sách chat. Kiểm tra quyền thành viên và RLS."
          : null,
      );
      setIsLoadingConversations(false);
    });

    return () => {
      isActive = false;
    };
  }, [currentUserId, conversationReloadAttempt]);

  useEffect(() => {
    const searchTerm = search.trim().replace(/[%_\\]/g, "\\$&");

    if (!currentUserId || Array.from(searchTerm).length < 2) return;

    let isActive = true;
    const timeoutId = window.setTimeout(async () => {
      const client = createClient();
      if (!client) {
        setSearchError(SUPABASE_CONFIG_ERROR);
        setIsSearching(false);
        return;
      }

      setIsSearching(true);
      setSearchError(null);
      setSearchResults([]);

      const pattern = `${searchTerm}%`;
      const [nameResult, usernameResult] = await Promise.all([
        client
          .from("profiles")
          .select("id, username, display_name, avatar_url")
          .neq("id", currentUserId)
          .ilike("display_name", pattern)
          .order("display_name")
          .limit(8),
        client
          .from("profiles")
          .select("id, username, display_name, avatar_url")
          .neq("id", currentUserId)
          .ilike("username", pattern)
          .order("username")
          .limit(8),
      ]);

      if (!isActive) return;

      if (nameResult.error || usernameResult.error) {
        setSearchError("Không tìm kiếm được người dùng. Hãy kiểm tra bảng profiles và quyền RLS.");
        setSearchResults([]);
        setIsSearching(false);
        return;
      }

      const uniqueProfiles = new Map<string, UserProfile>();
      for (const profile of [...(nameResult.data ?? []), ...(usernameResult.data ?? [])]) {
        uniqueProfiles.set(profile.id, profile as UserProfile);
      }

      setSearchResults([...uniqueProfiles.values()].slice(0, 12));
      setIsSearching(false);
    }, 250);

    return () => {
      isActive = false;
      window.clearTimeout(timeoutId);
    };
  }, [currentUserId, search]);

  useEffect(() => {
    if (!activeId || !currentUserId || !activeRecipientId) return;
    const conversationId = activeId;
    const userId = currentUserId;
    const recipientId = activeRecipientId;

    let isActive = true;
    async function loadMessages() {
      const client = createClient();
      if (!client) {
        if (isActive) {
          setMessageError(SUPABASE_CONFIG_ERROR);
          setIsLoadingMessages(false);
        }
        return;
      }

      const { messages: recentMessages, hasMore, error } = await fetchRecentMessages(
        client,
        conversationId,
      );

      if (!isActive) return;

      if (error) {
        setMessageError("Không tải được lịch sử tin nhắn.");
        setIsMessageLoadError(true);
        setMessages(pendingMessagesRef.current.get(conversationId) ?? []);
        loadedMessagesRef.current = [];
        setHasOlderMessages(false);
        setIsLoadingMessages(false);
        void syncRecentMessagesRef.current?.();
        return;
      }

      reconcilePendingMessages(conversationId, recentMessages);
      loadedMessagesRef.current = mergeConversationMessages(
        loadedMessagesRef.current ?? [],
        recentMessages,
        conversationId,
      );
      setHasOlderMessages(hasMore);
      setOlderMessagesError(null);
      setMessages((current) =>
        mergeConversationMessages(current, recentMessages, conversationId),
      );
      setMessageError(null);
      setIsMessageLoadError(false);
      setIsLoadingMessages(false);
      void markMessagesDelivered(client, recentMessages, conversationId, userId);
      const latestMessage = recentMessages[recentMessages.length - 1];
      if (isThreadOpen && latestMessage) {
        void markConversationRead(
          client,
          conversationId,
          userId,
          latestMessage.created_at,
        );
      }

      const [receiptResult, readResult] = await Promise.all([
        fetchDeliveredMessageIds(
          client,
          conversationId,
          userId,
          recentMessages
            .filter((message) => message.sender_id === userId)
            .map((message) => message.id),
        ),
        fetchRecipientReadAt(client, conversationId, recipientId),
      ]);
      if (!isActive) return;
      setDeliveredMessageIds((current) => mergeIds(current, receiptResult.messageIds));
      setRecipientLastReadAt(readResult.lastReadAt);
      void syncRecentMessagesRef.current?.();
    }

    void loadMessages();
    return () => {
      isActive = false;
    };
  }, [activeId, currentUserId, activeRecipientId, isThreadOpen, messageReloadAttempt, reconcilePendingMessages]);

  useEffect(() => {
    if (!activeId || !currentUserId || !activeRecipientId) return;
    const conversationId = activeId;
    const userId = currentUserId;
    const recipientId = activeRecipientId;

    let isActive = true;
    const maybeClient = createClient();
    if (!maybeClient) return;
    const client: SupabaseBrowserClient = maybeClient;
    let syncInFlight = false;

    async function syncRecentMessages() {
      if (syncInFlight) return;
      const latestLoadedMessage = loadedMessagesRef.current?.at(-1) ?? null;

      syncInFlight = true;
      try {
        const catchupResult = latestLoadedMessage
          ? await fetchMessagesAfter(client, conversationId, latestLoadedMessage)
          : await fetchRecentMessages(client, conversationId);
        const recentMessages = catchupResult.messages;
        const error = catchupResult.error;
        if (!isActive || error) return;

        if (!latestLoadedMessage && "hasMore" in catchupResult) {
          setHasOlderMessages(catchupResult.hasMore);
        }
        setMessageError(null);
        setIsMessageLoadError(false);
        reconcilePendingMessages(conversationId, recentMessages);
        const knownMessageIds = new Set(
          (loadedMessagesRef.current ?? []).map((message) => message.id),
        );
        const newMessages = recentMessages.filter((message) => !knownMessageIds.has(message.id));
        loadedMessagesRef.current = mergeConversationMessages(
          loadedMessagesRef.current ?? [],
          recentMessages,
          conversationId,
        );
        if (newMessages.length > 0 && !shouldScrollToLatestRef.current) {
          setShowJumpToLatest(true);
        }
        setMessages((current) =>
          mergeConversationMessages(current, recentMessages, conversationId),
        );
        void markMessagesDelivered(client, newMessages, conversationId, userId);
        const latestMessage = recentMessages[recentMessages.length - 1];
        if (isThreadOpen && latestMessage) {
          void markConversationRead(
            client,
            conversationId,
            userId,
            latestMessage.created_at,
          );
        }

        const ownLoadedMessageIds = (loadedMessagesRef.current ?? [])
          .filter((message) => message.sender_id === userId)
          .map((message) => message.id);
        const [receiptResult, readResult] = await Promise.all([
          fetchDeliveredMessageIds(client, conversationId, userId, ownLoadedMessageIds),
          fetchRecipientReadAt(client, conversationId, recipientId),
        ]);
        if (!isActive) return;
        if (!receiptResult.error) {
          setDeliveredMessageIds((current) =>
            mergeIds(current, receiptResult.messageIds),
          );
        }
        if (!readResult.error) setRecipientLastReadAt(readResult.lastReadAt);
      } catch (error) {
        if (process.env.NODE_ENV === "development") {
          console.warn("[chat] realtime catch-up failed", error);
        }
      } finally {
        syncInFlight = false;
      }
    }

    syncRecentMessagesRef.current = syncRecentMessages;

    const channel = client
      .channel(`conversation:${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!isActive) return;

          const row = payload.new as Record<string, unknown>;
          if (
            typeof row.id !== "string" ||
            row.conversation_id !== conversationId ||
            typeof row.body !== "string" ||
            typeof row.created_at !== "string" ||
            (row.sender_id !== null && typeof row.sender_id !== "string") ||
            (row.client_message_id !== null && typeof row.client_message_id !== "string")
          ) {
            return;
          }

          const incomingMessage: ChatMessage = {
            id: row.id,
            conversation_id: conversationId,
            sender_id: row.sender_id as string | null,
            client_message_id:
              typeof row.client_message_id === "string" ? row.client_message_id : null,
            body: row.body,
            created_at: row.created_at,
          };

          const isNewMessage = !loadedMessagesRef.current?.some(
            (message) =>
              message.id === incomingMessage.id ||
              (incomingMessage.client_message_id !== null &&
                message.client_message_id === incomingMessage.client_message_id),
          );
          if (incomingMessage.client_message_id) {
            removePendingMessage(conversationId, incomingMessage.client_message_id);
          }
          loadedMessagesRef.current = mergeConversationMessages(
            loadedMessagesRef.current ?? [],
            [incomingMessage],
            conversationId,
          );
          if (isNewMessage && !shouldScrollToLatestRef.current) {
            setShowJumpToLatest(true);
          }
          setMessages((current) =>
            mergeConversationMessages(current, [incomingMessage], conversationId),
          );
          setConversations((current) => {
            const existing = current.find((conversation) => conversation.id === conversationId);
            if (!existing) return current;
            if (shouldKeepConversationPreview(existing, incomingMessage)) return current;

            return [
              {
                ...existing,
                lastMessage: incomingMessage.body,
                lastMessageAt: incomingMessage.created_at,
              },
              ...current.filter((conversation) => conversation.id !== conversationId),
            ];
          });
          if (incomingMessage.sender_id !== userId) {
            if (isThreadOpen) {
              void markConversationRead(
                client,
                conversationId,
                userId,
                incomingMessage.created_at,
              );
            }
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_receipts",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!isActive) return;

          const row = payload.new as Record<string, unknown>;
          if (
            row.conversation_id !== conversationId ||
            row.user_id === userId ||
            typeof row.message_id !== "string"
          ) {
            return;
          }

          setDeliveredMessageIds((current) => {
            return mergeIds(current, [row.message_id as string]);
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversation_members",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!isActive) return;

          const row = payload.new as Record<string, unknown>;
          if (row.conversation_id !== conversationId || row.user_id !== recipientId) return;

          setRecipientLastReadAt(
            typeof row.last_read_at === "string" ? row.last_read_at : null,
          );
        },
      )
      .subscribe((status) => {
        if (!isActive) return;

        if (status === "SUBSCRIBED") {
          if (loadedMessagesRef.current !== null) {
            void syncRecentMessages();
          }
          setRealtimeStatus("connected");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setRealtimeStatus("error");
        } else if (status === "CLOSED") {
          setRealtimeStatus("idle");
        } else {
          setRealtimeStatus("connecting");
        }
      });

    return () => {
      isActive = false;
      if (syncRecentMessagesRef.current === syncRecentMessages) {
        syncRecentMessagesRef.current = null;
      }
      void client.removeChannel(channel);
    };
  }, [activeId, currentUserId, activeRecipientId, isThreadOpen, reconcilePendingMessages, removePendingMessage]);

  useEffect(() => {
    if (isLoadingMessages) return;

    const scrollContainer = messagesScrollRef.current;
    const prependRestore = pendingPrependScrollRestoreRef.current;
    if (scrollContainer && prependRestore) {
      scrollContainer.scrollTop =
        prependRestore.scrollTop + (scrollContainer.scrollHeight - prependRestore.scrollHeight);
      pendingPrependScrollRestoreRef.current = null;
      return;
    }

    const savedScrollTop = pendingScrollRestoreRef.current;
    if (scrollContainer && savedScrollTop !== null) {
      scrollContainer.scrollTop = savedScrollTop;
      pendingScrollRestoreRef.current = null;
      return;
    }

    if (shouldScrollToLatestRef.current) {
      scrollElementToLatest(messagesEndRef.current);
    }
  }, [messages, isLoadingMessages]);

  useEffect(() => {
    const input = messageInputRef.current;
    if (!input) return;

    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 128)}px`;
  }, [draft]);

  useEffect(
    () => () => {
      if (copyFeedbackTimeoutRef.current !== null) {
        window.clearTimeout(copyFeedbackTimeoutRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (activeId && isThreadOpen) messageInputRef.current?.focus();
  }, [activeId, isThreadOpen]);

  function openConversation(id: string) {
    if (activeId === id) {
      setIsThreadOpen(true);
      return;
    }
    rememberActiveConversationScroll();
    restoreConversationScroll(id);
    activeIdRef.current = id;
    setActiveMessageActionsId(null);
    setShowJumpToLatest(false);
    setActiveId(id);
    loadedMessagesRef.current = null;
    setDeliveredMessageIds(new Set());
    setRecipientLastReadAt(null);
    setRealtimeStatus("connecting");
    setConversationError(null);
    setMessageError(null);
    setIsMessageLoadError(false);
    setHasOlderMessages(false);
    setOlderMessagesError(null);
    setIsLoadingOlderMessages(false);
    loadingOlderRef.current = false;
    pendingPrependScrollRestoreRef.current = null;
    setMessages(pendingMessagesRef.current.get(id) ?? []);
    setIsLoadingMessages(true);
    setDraft("");
    setIsEmojiPickerOpen(false);
    setIsAttachmentMenuOpen(false);
    setIsThreadOpen(true);
  }

  function startNewConversation() {
    setSearch("");
    setConversationError(null);
    setIsThreadOpen(false);
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
  }

  function rememberActiveConversationScroll() {
    const conversationId = activeIdRef.current;
    const element = messagesScrollRef.current;
    if (!conversationId || !element) return;

    conversationScrollPositionsRef.current.set(conversationId, {
      scrollTop: element.scrollTop,
      isNearBottom:
        element.scrollHeight - element.scrollTop - element.clientHeight < 120,
    });
  }

  function restoreConversationScroll(conversationId: string) {
    const savedPosition = conversationScrollPositionsRef.current.get(conversationId);
    pendingScrollRestoreRef.current = savedPosition?.scrollTop ?? null;
    shouldScrollToLatestRef.current = savedPosition?.isNearBottom ?? true;
  }

  function retryConversationLoad() {
    setIsLoadingConversations(true);
    setConversationListError(null);
    setConversationReloadAttempt((attempt) => attempt + 1);
  }

  function retryMessageLoad() {
    if (!activeId) return;
    setIsLoadingMessages(true);
    setIsMessageLoadError(false);
    setMessageError(null);
    setMessageReloadAttempt((attempt) => attempt + 1);
  }

  async function loadOlderMessages() {
    const conversationId = activeIdRef.current;
    const serverMessages = loadedMessagesRef.current ?? [];
    const oldestMessage = serverMessages[0];
    if (
      !conversationId ||
      !oldestMessage ||
      !hasOlderMessages ||
      loadingOlderRef.current
    ) {
      return;
    }

    const client = createClient();
    if (!client) {
      setOlderMessagesError(SUPABASE_CONFIG_ERROR);
      return;
    }

    loadingOlderRef.current = true;
    setIsLoadingOlderMessages(true);
    setOlderMessagesError(null);
    const scrollContainer = messagesScrollRef.current;
    if (scrollContainer) {
      pendingPrependScrollRestoreRef.current = {
        scrollTop: scrollContainer.scrollTop,
        scrollHeight: scrollContainer.scrollHeight,
      };
    }

    try {
      const { messages: olderMessages, hasMore, error } = await fetchOlderMessages(
        client,
        conversationId,
        oldestMessage,
      );
      if (activeIdRef.current !== conversationId) return;
      if (error) {
        pendingPrependScrollRestoreRef.current = null;
        setOlderMessagesError("Không tải được tin nhắn cũ hơn. Hãy thử lại.");
        return;
      }

      loadedMessagesRef.current = mergeConversationMessages(
        loadedMessagesRef.current ?? [],
        olderMessages,
        conversationId,
      );
      reconcilePendingMessages(conversationId, olderMessages);
      setMessages((current) =>
        mergeConversationMessages(current, olderMessages, conversationId),
      );
      setHasOlderMessages(hasMore);
      if (currentUserId) {
        void markMessagesDelivered(client, olderMessages, conversationId, currentUserId);
        const ownMessageIds = olderMessages
          .filter((message) => message.sender_id === currentUserId)
          .map((message) => message.id);
        const receiptResult = await fetchDeliveredMessageIds(
          client,
          conversationId,
          currentUserId,
          ownMessageIds,
        );
        if (activeIdRef.current === conversationId && !receiptResult.error) {
          setDeliveredMessageIds((current) =>
            mergeIds(current, receiptResult.messageIds),
          );
        }
      }
    } catch {
      if (activeIdRef.current === conversationId) {
        pendingPrependScrollRestoreRef.current = null;
        setOlderMessagesError("Không tải được tin nhắn cũ hơn. Hãy thử lại.");
      }
    } finally {
      if (activeIdRef.current === conversationId) {
        loadingOlderRef.current = false;
        setIsLoadingOlderMessages(false);
      }
    }
  }

  async function persistPendingMessage(message: ChatMessage) {
    const client = createClient();
    if (!client || !currentUserId || !message.client_message_id) {
      savePendingMessage({ ...message, local_send_state: "failed" });
      return;
    }

    const requestStartedAt = readMonotonicTime();
    let savedMessage: ChatMessage | null = null;
    let sendError: { code?: string; message?: string; details?: string | null; hint?: string | null } | null = null;

    try {
      const { data, error } = await client
        .from("messages")
        .insert({
          conversation_id: message.conversation_id,
          sender_id: currentUserId,
          client_message_id: message.client_message_id,
          body: message.body,
        })
        .select("id, conversation_id, sender_id, client_message_id, body, created_at")
        .single();

      if (error) {
        sendError = error;
      } else if (data) {
        savedMessage = data as ChatMessage;
      }

      // A duplicate key means an earlier attempt reached Postgres but its
      // response was lost. Read the existing row and confirm that same send.
      if (!savedMessage && error?.code === "23505") {
        const { data: existingMessage, error: lookupError } = await client
          .from("messages")
          .select("id, conversation_id, sender_id, client_message_id, body, created_at")
          .eq("conversation_id", message.conversation_id)
          .eq("sender_id", currentUserId)
          .eq("client_message_id", message.client_message_id)
          .maybeSingle();
        if (!lookupError && existingMessage) {
          savedMessage = existingMessage as ChatMessage;
          sendError = null;
        } else if (lookupError) {
          sendError = lookupError;
        }
      }
    } catch (caughtError) {
      sendError = {
        message: caughtError instanceof Error ? caughtError.message : String(caughtError),
      };
    }

    if (!savedMessage) {
      const stillPending = (pendingMessagesRef.current.get(message.conversation_id) ?? []).some(
        (pendingMessage) => pendingMessage.client_message_id === message.client_message_id,
      );
      if (!stillPending) return;

      if (process.env.NODE_ENV === "development") {
        const errorDescription = sendError
          ? describeSupabaseError(sendError)
          : "Supabase không trả về tin nhắn đã lưu.";
        console.error(
          `[chat] message insert failed: ${errorDescription} | clientMessageId=${message.client_message_id}`,
        );
      }
      savePendingMessage({ ...message, local_send_state: "failed" });
      return;
    }

    const confirmedMessage = savedMessage;
    reconcilePendingMessages(message.conversation_id, [confirmedMessage]);
    if (activeIdRef.current === message.conversation_id) {
      loadedMessagesRef.current = mergeConversationMessages(
        loadedMessagesRef.current ?? [],
        [confirmedMessage],
        message.conversation_id,
      );
      setMessages((current) =>
        mergeConversationMessages(current, [confirmedMessage], message.conversation_id),
      );
    }
    setConversations((current) => {
      const existing = current.find((conversation) => conversation.id === message.conversation_id);
      if (!existing) return current;
      if (shouldKeepConversationPreview(existing, confirmedMessage)) return current;
      return [
        {
          ...existing,
          lastMessage: confirmedMessage.body,
          lastMessageAt: confirmedMessage.created_at,
        },
        ...current.filter((conversation) => conversation.id !== message.conversation_id),
      ];
    });

    if (process.env.NODE_ENV === "development") {
      console.info("[chat] message confirmed", {
        clientMessageId: message.client_message_id,
        insertResponseMs: Math.round(readMonotonicTime() - requestStartedAt),
      });
    }
  }

  function enqueueMessage(message: ChatMessage) {
    const clientMessageId = message.client_message_id;
    if (!clientMessageId || queuedSendIdsRef.current.has(clientMessageId)) return;

    queuedSendIdsRef.current.add(clientMessageId);
    savePendingMessage({ ...message, local_send_state: "sending" });
    setPendingSendCount((count) => count + 1);

    const previousTask = sendQueuesRef.current.get(message.conversation_id) ?? Promise.resolve();
    const nextTask = previousTask
      .catch(() => undefined)
      .then(() => persistPendingMessage(message))
      .catch((error) => {
        const stillPending = (pendingMessagesRef.current.get(message.conversation_id) ?? []).some(
          (pendingMessage) => pendingMessage.client_message_id === clientMessageId,
        );
        if (stillPending) savePendingMessage({ ...message, local_send_state: "failed" });
        if (process.env.NODE_ENV === "development") {
          console.error("[chat] message send queue failed", error);
        }
      });
    sendQueuesRef.current.set(message.conversation_id, nextTask);

    void nextTask.then(() => {
      queuedSendIdsRef.current.delete(clientMessageId);
      setPendingSendCount((count) => Math.max(0, count - 1));
      if (sendQueuesRef.current.get(message.conversation_id) === nextTask) {
        sendQueuesRef.current.delete(message.conversation_id);
      }
    });
  }

  async function copyMessage(message: ChatMessage) {
    if (copyFeedbackTimeoutRef.current !== null) {
      window.clearTimeout(copyFeedbackTimeoutRef.current);
    }

    try {
      await navigator.clipboard.writeText(message.body);
      setCopiedMessageId(message.id);
      setCopyStatus("Đã sao chép tin nhắn");
    } catch {
      setCopiedMessageId(null);
      setCopyStatus("Không sao chép được tin nhắn");
    }

    setActiveMessageActionsId(null);
    copyFeedbackTimeoutRef.current = window.setTimeout(() => {
      setCopiedMessageId(null);
      setCopyStatus(null);
      copyFeedbackTimeoutRef.current = null;
    }, 1800);
  }

  async function openDirectConversation(profile: UserProfile) {
    setOpeningUserId(profile.id);
    setConversationError(null);
    const client = createClient();
    if (!client) {
      setConversationError(SUPABASE_CONFIG_ERROR);
      setOpeningUserId(null);
      return;
    }

    const { data, error } = await client.rpc("get_or_create_direct_conversation", {
      target_user_id: profile.id,
    });

    if (error || typeof data !== "string") {
      setConversationError(
        "Chưa tạo được đoạn chat. Kiểm tra RPC get_or_create_direct_conversation đã có trên Supabase.",
      );
      setOpeningUserId(null);
      return;
    }

    const conversation: Conversation = {
      id: data,
      participant: profile,
      lastMessage: "Chưa có tin nhắn",
      lastMessageAt: null,
    };

    setConversations((current) => [
      conversation,
      ...current.filter((item) => item.id !== data),
    ]);
    if (activeId !== data) {
      rememberActiveConversationScroll();
      restoreConversationScroll(data);
      setActiveMessageActionsId(null);
      setShowJumpToLatest(false);
      activeIdRef.current = data;
      loadedMessagesRef.current = null;
      setHasOlderMessages(false);
      setOlderMessagesError(null);
      setIsLoadingOlderMessages(false);
      loadingOlderRef.current = false;
      pendingPrependScrollRestoreRef.current = null;
      setMessages(pendingMessagesRef.current.get(data) ?? []);
      setDeliveredMessageIds(new Set());
      setRecipientLastReadAt(null);
      setMessageError(null);
      setIsMessageLoadError(false);
      setIsLoadingMessages(true);
      setDraft("");
      setRealtimeStatus("connecting");
      setActiveId(data);
    }
    setSearch("");
    setSearchResults([]);
    setIsThreadOpen(true);
    setOpeningUserId(null);
  }

  function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!activeId || !currentUserId || !body) return;
    if (!createClient()) {
      setMessageError(SUPABASE_CONFIG_ERROR);
      return;
    }

    const clientMessageId = crypto.randomUUID();
    const now = readWallClockTime();
    const latestLoadedTimestamp = Date.parse(loadedMessagesRef.current?.at(-1)?.created_at ?? "");
    optimisticTimestampRef.current = Math.max(
      now,
      optimisticTimestampRef.current + 1,
      Number.isNaN(latestLoadedTimestamp) ? 0 : latestLoadedTimestamp + 1,
    );
    const optimisticMessage: ChatMessage = {
      id: `pending:${clientMessageId}`,
      conversation_id: activeId,
      sender_id: currentUserId,
      client_message_id: clientMessageId,
      body,
      created_at: new Date(optimisticTimestampRef.current).toISOString(),
      local_send_state: "sending",
    };

    setMessageError(null);
    setIsMessageLoadError(false);
    shouldScrollToLatestRef.current = true;
    setShowJumpToLatest(false);
    setDraft("");
    setIsEmojiPickerOpen(false);
    setIsAttachmentMenuOpen(false);
    enqueueMessage(optimisticMessage);
    messageInputRef.current?.focus({ preventScroll: true });
  }

  const recipientReadTimestamp = recipientLastReadAt
    ? Date.parse(recipientLastReadAt)
    : Number.NaN;
  const seenMessageId = Number.isNaN(recipientReadTimestamp)
    ? null
    : [...messages]
        .reverse()
        .find(
          (message) =>
            !message.local_send_state &&
            message.sender_id === currentUserId &&
            Date.parse(message.created_at) <= recipientReadTimestamp,
        )?.id ?? null;

  return (
    <main className="h-dvh overflow-hidden bg-[var(--background)] p-0 text-[var(--foreground)] md:p-2 lg:p-5">
      <div className="mx-auto flex h-full max-w-[1920px] gap-0 md:gap-0 lg:gap-5">
        <aside className="hidden w-14 shrink-0 flex-col items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] py-4 lg:flex lg:w-16">
          <nav aria-label="Điều hướng chính" className="flex flex-col items-center gap-4">
            <Link aria-label="Haloo trang chủ" className="mb-1 block rounded-lg p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]" href="/">
              <BrandMark className="size-9 object-contain" />
            </Link>
            <Link
              aria-current="page"
              aria-label="Tin nhắn"
              className="grid size-11 place-items-center rounded-lg bg-[var(--active-surface)] text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              href="/"
              title="Tin nhắn"
            >
              <Icon className="size-[21px]" name="chat" />
            </Link>
          </nav>

          <Link
            aria-label="Tài khoản"
            className="grid size-10 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs font-semibold text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            href="/account"
            title="Tài khoản"
          >
            {currentProfile ? (
              <ProfileAvatar className="size-10 text-xs" profile={currentProfile} />
            ) : (
              "…"
            )}
          </Link>
        </aside>

        <section
          className={`${isThreadOpen ? "hidden" : "flex"} w-full shrink-0 flex-col border-[var(--border-subtle)] bg-[var(--surface-panel)] md:flex md:w-[260px] md:rounded-xl md:border lg:w-[320px] xl:w-[440px] 2xl:w-[480px] 2xl:rounded-2xl`}
        >
          <header className="flex h-[84px] shrink-0 items-center justify-between px-4 sm:px-5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
                HALOO MESSENGER
              </p>
              <h1 className="mt-1 text-[24px] font-semibold tracking-[-0.03em] text-[var(--foreground)]">
                Đoạn chat
              </h1>
            </div>
            <button
              aria-label="Tạo chat mới"
              className="grid size-11 place-items-center rounded-full bg-[var(--accent)] text-white transition-colors hover:bg-[#1f75ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-panel)]"
              onClick={startNewConversation}
              title="Tạo chat mới"
              type="button"
            >
              <Icon className="size-5" name="compose" />
            </button>
          </header>

          <div className="px-3 pb-3 sm:px-4">
            <label className="flex h-11 items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-[var(--text-secondary)] transition-colors focus-within:border-[var(--accent)]">
              <Icon className="size-[18px] shrink-0" name="search" />
              <input
                ref={searchInputRef}
                aria-label="Tìm người dùng"
                className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--text-secondary)]"
                onChange={(event) => {
                  const value = event.target.value;
                  setSearch(value);
                  setConversationError(null);
                  if (Array.from(value.trim()).length < 2) {
                    setSearchResults([]);
                    setSearchError(null);
                    setIsSearching(false);
                  }
                }}
                placeholder="Tìm người dùng"
                value={search}
              />
            </label>
          </div>

          <div aria-busy={isLoadingConversations} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 sm:px-2.5">
            {normalizedSearch ? (
              <>
                <div className="mb-2 flex items-center justify-between px-3 pt-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--text-secondary)]">
                    Người dùng
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {searchResults.length}
                  </span>
                </div>
                {Array.from(normalizedSearch).length < 2 ? (
                  <p className="px-3 py-4 text-sm leading-5 text-[var(--text-secondary)]">
                    Nhập ít nhất 2 ký tự để tìm người dùng.
                  </p>
                ) : null}
                {Array.from(normalizedSearch).length >= 2 && isLoadingProfile ? (
                  <p className="px-3 py-4 text-sm text-[var(--text-secondary)]" role="status">Đang tải tài khoản…</p>
                ) : null}
                {Array.from(normalizedSearch).length >= 2 && !isLoadingProfile && !currentUserId ? (
                  <p className="px-3 py-4 text-sm leading-5 text-[#ffb4ab]" role="alert">
                    {profileError ?? "Cần đăng nhập để tìm người dùng."}
                  </p>
                ) : null}
                {isSearching ? (
                  <p className="px-3 py-4 text-sm text-[var(--text-secondary)]" role="status">Đang tìm…</p>
                ) : null}
                {searchError ? (
                  <p className="mx-2 my-3 border-l-2 border-[#ffb4ab] bg-[var(--surface-elevated)] px-3 py-2 text-sm leading-5 text-[#ffb4ab]" role="alert">
                    {searchError}
                  </p>
                ) : null}
                {currentUserId && !isSearching && !searchError && Array.from(normalizedSearch).length >= 2 && searchResults.length === 0 ? (
                  <p className="px-3 py-4 text-sm leading-5 text-[var(--text-secondary)]">
                    Không tìm thấy người dùng phù hợp.
                  </p>
                ) : null}
                <div className="space-y-1">
                  {searchResults.map((profile) => (
                    <button
                      className="flex min-h-[68px] w-full items-center gap-3 border-b border-[var(--border-subtle)] px-3 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] disabled:cursor-wait disabled:opacity-60"
                      disabled={openingUserId !== null}
                      key={profile.id}
                      onClick={() => void openDirectConversation(profile)}
                      type="button"
                    >
                      <ProfileAvatar className="size-12 text-sm" profile={profile} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-[var(--foreground)]">
                          {profile.display_name}
                        </span>
                        <span className="mt-1 block truncate text-xs text-[var(--text-secondary)]">
                          {profile.username ? `@${profile.username}` : "Người dùng Haloo"}
                        </span>
                      </span>
                      <span className="text-xs text-[var(--text-secondary)]">
                        {openingUserId === profile.id ? "Đang mở…" : "Nhắn tin"}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between px-3 pt-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--text-secondary)]">
                    Gần đây
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {conversations.length}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {conversations.map((conversation) => (
                    <button
                      aria-pressed={activeId === conversation.id}
                      className={`flex min-h-[76px] w-full items-center gap-3 rounded-xl border-l-2 px-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] ${
                        activeId === conversation.id
                          ? "border-l-[var(--accent)] bg-[var(--active-surface)]"
                          : "border-l-transparent hover:bg-[var(--surface-elevated)]"
                      }`}
                      key={conversation.id}
                      onClick={() => openConversation(conversation.id)}
                      type="button"
                    >
                      <ProfileAvatar className="size-12 text-sm" profile={conversation.participant} />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-baseline justify-between gap-2">
                          <span className="block truncate text-[15px] font-semibold text-[var(--foreground)]">
                            {conversation.participant.display_name}
                          </span>
                          <time className="shrink-0 text-xs text-[var(--text-secondary)]" dateTime={conversation.lastMessageAt ?? undefined}>
                            {formatConversationTime(conversation.lastMessageAt)}
                          </time>
                        </span>
                        <span className="mt-1 block truncate text-sm text-[var(--text-secondary)]">
                          {conversation.lastMessage}
                        </span>
                      </span>
                    </button>
                  ))}
                  {isLoadingConversations && conversations.length === 0 ? (
                    <p className="px-3 py-5 text-sm leading-5 text-[var(--text-secondary)]" role="status">
                      Đang tải đoạn chat…
                    </p>
                  ) : null}
                  {conversationListError ? (
                    <div className="mx-2 my-3 border-l-2 border-[#ffb4ab] bg-[var(--surface-elevated)] px-3 py-3 text-sm leading-5 text-[#ffb4ab]" role="alert">
                      <p>{conversationListError}</p>
                      {currentUserId ? (
                        <button
                          className="mt-2 min-h-10 rounded-md px-2 text-sm font-medium text-[var(--foreground)] underline underline-offset-4 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                          onClick={retryConversationLoad}
                          type="button"
                        >
                          Thử tải lại
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {!isLoadingConversations && !conversationListError && conversations.length === 0 ? (
                    <p className="px-3 py-5 text-sm leading-5 text-[var(--text-secondary)]">
                      Chưa có đoạn chat. Tìm tên hoặc username để bắt đầu.
                    </p>
                  ) : null}
                </div>
              </>
            )}
            {conversationError ? (
              <p className="mx-2 my-3 border-l-2 border-[#ffb4ab] bg-[var(--surface-elevated)] px-3 py-2 text-sm leading-5 text-[#ffb4ab]" role="alert">
                {conversationError}
              </p>
            ) : null}
          </div>

          <footer className="flex min-h-12 items-center border-t border-[var(--border-subtle)] px-4 py-3">
            <p className="truncate text-xs text-[var(--text-secondary)]">
              {profileError ?? (currentProfile ? `Đăng nhập: ${currentProfile.display_name}` : "Đang tải hồ sơ…")}
            </p>
          </footer>
        </section>

        <section
          className={`${isThreadOpen ? "flex" : "hidden"} min-w-0 flex-1 flex-col overflow-hidden border-[var(--border-subtle)] bg-[var(--chat-canvas)] md:flex md:rounded-xl md:border 2xl:rounded-2xl`}
        >
          <header className="flex h-[72px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 sm:h-[88px] sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <button
                aria-label="Quay lại danh sách"
                className="grid size-11 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] md:hidden"
                onClick={() => setIsThreadOpen(false)}
                title="Quay lại danh sách hội thoại"
                type="button"
              >
                <Icon className="size-5" name="back" />
              </button>
              {activeConversation ? (
                <ProfileAvatar className="size-11 text-sm" profile={activeConversation.participant} />
              ) : (
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
                  <Icon className="size-5" name="chat" />
                </span>
              )}
              <span className="min-w-0">
                <span className="block truncate text-base font-semibold text-[var(--foreground)] sm:text-lg">
                  {activeConversation?.participant.display_name ?? "Đoạn chat"}
                </span>
                {activeConversation?.participant.username ? (
                  <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                    @{activeConversation.participant.username}
                  </span>
                ) : null}
                {activeConversation ? (
                  <span
                    className={`mt-1 flex items-center gap-1.5 text-[10px] ${
                      realtimeStatus === "connected"
                        ? "text-[var(--text-secondary)]"
                        : realtimeStatus === "error"
                          ? "text-[#ffb4ab]"
                          : "text-[var(--text-secondary)]"
                    }`}
                    role="status"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${
                        realtimeStatus === "connected"
                          ? "bg-[#8ab4f8]"
                          : realtimeStatus === "error"
                            ? "bg-[#ffb4ab]"
                            : "bg-[var(--text-secondary)]"
                      }`}
                    />
                    {realtimeStatus === "connected"
                      ? "Đã kết nối"
                      : realtimeStatus === "error"
                        ? "Mất kết nối"
                        : realtimeStatus === "connecting"
                          ? "Đang kết nối…"
                          : "Chưa kết nối"}
                  </span>
                ) : null}
              </span>
            </div>
          </header>

          <div
            ref={messagesScrollRef}
            aria-busy={isLoadingMessages}
            aria-label="Lịch sử tin nhắn"
            className="chat-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--chat-canvas)] px-3 py-4 sm:px-6 sm:py-6"
            onScroll={(event) => {
              const element = event.currentTarget;
              if (
                element.scrollTop < 72 &&
                hasOlderMessages &&
                !loadingOlderRef.current
              ) {
                void loadOlderMessages();
              }
              const isNearBottom =
                element.scrollHeight - element.scrollTop - element.clientHeight < 120;
              shouldScrollToLatestRef.current = isNearBottom;
              const conversationId = activeIdRef.current;
              if (conversationId) {
                conversationScrollPositionsRef.current.set(conversationId, {
                  scrollTop: element.scrollTop,
                  isNearBottom,
                });
              }
              if (isNearBottom) setShowJumpToLatest(false);
            }}
            role="region"
          >
            <div className="mx-0 flex w-full flex-1 flex-col justify-end gap-1">
              {hasOlderMessages || isLoadingOlderMessages || olderMessagesError ? (
                <div className="flex min-h-10 items-center justify-center gap-3 py-2">
                  {hasOlderMessages || olderMessagesError ? (
                    <button
                      className="min-h-10 rounded-lg px-3 text-sm font-medium text-[var(--text-secondary)] underline underline-offset-4 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-60"
                      disabled={isLoadingOlderMessages}
                      onClick={() => void loadOlderMessages()}
                      type="button"
                    >
                      {isLoadingOlderMessages
                        ? "Đang tải tin cũ…"
                        : olderMessagesError ?? "Tải tin nhắn cũ hơn"}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {messageError ? (
                <div className="mb-2 border-l-2 border-[#ffb4ab] bg-[var(--surface-elevated)] px-4 py-3 text-sm leading-5 text-[#ffb4ab]" role="alert">
                  <p>{messageError}</p>
                  {isMessageLoadError ? (
                    <button
                      className="mt-2 min-h-10 rounded-md px-2 text-sm font-medium text-[var(--foreground)] underline underline-offset-4 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      onClick={retryMessageLoad}
                      type="button"
                    >
                      Thử tải lại
                    </button>
                  ) : null}
                </div>
              ) : null}
              {isLoadingMessages ? (
              <p className="my-auto text-center text-sm text-[var(--text-secondary)]" role="status">
                  Đang tải lịch sử tin nhắn…
                </p>
              ) : null}
              {!isLoadingMessages && !messageError && messages.length === 0 ? (
                <div className="my-auto grid place-items-center px-6 py-12 text-center">
                  <Icon className="size-8 text-[var(--text-secondary)]" name="chat" />
                  <p className="mt-4 text-base font-semibold text-[var(--foreground)]">
                    {activeConversation ? "Chưa có tin nhắn" : "Chọn người để bắt đầu"}
                  </p>
                  <p className="mt-2 max-w-sm text-sm leading-5 text-[var(--text-secondary)]">
                    {activeConversation
                      ? "Gửi lời chào đầu tiên nhé. Tin nhắn sẽ được lưu vào cuộc trò chuyện này."
                      : "Tìm tên hoặc username ở cột bên trái."}
                  </p>
                </div>
              ) : null}
              {messages.map((message, index) => {
                const isOwnMessage = message.sender_id === currentUserId;
                const previousMessage = messages[index - 1];
                const nextMessage = messages[index + 1];
                const startsNewDay =
                  !previousMessage ||
                  getLocalDateKey(previousMessage.created_at) !== getLocalDateKey(message.created_at);
                const startsNewGroup =
                  !previousMessage || !areMessagesInSameGroup(previousMessage, message);
                const endsGroup =
                  !nextMessage || !areMessagesInSameGroup(message, nextMessage);
                const showIncomingAvatar =
                  !isOwnMessage &&
                  (startsNewGroup || previousMessage?.sender_id === currentUserId);
                const wasDelivered = deliveredMessageIds.has(message.id);
                const wasSeen = !message.local_send_state && seenMessageId === message.id;
                const showMessageTime = shouldShowMessageTime(messages, index);
                const formattedMessageTime = formatMessageTime(message.created_at);

                return (
                  <div className={`flex w-full flex-col ${!endsGroup ? "gap-0.5" : "gap-1.5"}`} key={message.client_message_id ?? message.id}>
                    {startsNewDay ? (
                      <div
                        aria-label={formatMessageDate(message.created_at)}
                        className="my-3 flex items-center justify-center gap-3"
                        role="separator"
                      >
                        <span aria-hidden="true" className="h-px max-w-28 flex-1 bg-white/10" />
                        <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-1 text-xs text-[var(--text-secondary)]">
                          {formatMessageDate(message.created_at)}
                        </span>
                        <span aria-hidden="true" className="h-px max-w-28 flex-1 bg-white/10" />
                      </div>
                    ) : null}
                    <div
                      className={`flex w-full items-end gap-2 ${isOwnMessage ? "justify-end" : "justify-start"}`}
                      onPointerDown={(event) => {
                        if (event.pointerType === "touch") {
                          setActiveMessageActionsId((current) =>
                            current === message.id ? null : message.id,
                          );
                        }
                      }}
                    >
                      {!isOwnMessage && activeConversation ? (
                        showIncomingAvatar ? (
                          <ProfileAvatar
                            className="mb-0.5 size-9 text-xs"
                            profile={activeConversation.participant}
                          />
                        ) : (
                          <span aria-hidden="true" className="size-9 shrink-0" />
                        )
                      ) : null}
                      <div className={`group relative flex min-w-0 max-w-[82%] flex-col sm:max-w-[72%] ${isOwnMessage ? "items-end" : "items-start"}`}>
                        <div
                          className={`px-4 py-2.5 text-[var(--foreground)] ${
                            isOwnMessage
                              ? `rounded-[18px] bg-[var(--message-outgoing)] text-white ${
                                  !startsNewGroup ? "rounded-tr-[5px]" : ""
                                } ${
                                  endsGroup
                                    ? "relative rounded-br-[5px] after:absolute after:-right-2 after:bottom-0 after:size-3 after:bg-[var(--message-outgoing)] after:content-[''] after:[clip-path:polygon(0_0,100%_100%,0_100%)]"
                                    : "rounded-br-[18px]"
                                }`
                              : `rounded-[18px] bg-[var(--message-incoming)] text-[var(--foreground)] ${
                                  !startsNewGroup ? "rounded-tl-[5px]" : ""
                                } ${endsGroup ? "rounded-bl-[5px]" : "rounded-bl-[18px]"}`
                          }`}
                        >
                          <div className={isOwnMessage ? "flex items-end gap-3" : ""}>
                            <p className="min-w-0 whitespace-pre-wrap break-words text-[15px] leading-relaxed sm:text-base">
                              {message.body}
                            </p>
                            {isOwnMessage && !message.local_send_state ? (
                              <MessageDeliveryIcon delivered={wasDelivered} />
                            ) : null}
                          </div>
                          {showMessageTime ? (
                            <p className={`mt-1 text-xs leading-4 ${isOwnMessage ? "text-white" : "text-[#c5c5c5]"}`}>
                              {formattedMessageTime}
                            </p>
                          ) : null}
                        </div>
                        {message.local_send_state === "sending" ? (
                          <span className="mr-1 mt-1 text-xs text-[var(--text-secondary)]" role="status">
                            Đang gửi…
                          </span>
                        ) : null}
                        {message.local_send_state === "failed" ? (
                          <div className="mr-1 mt-1 flex items-center gap-2 text-xs text-[#ffb4ab]">
                            <span role="status">Chưa gửi được</span>
                            <button
                              aria-label="Gửi lại tin nhắn"
                              className="min-h-8 rounded-md px-2 font-semibold underline underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                              onClick={() => enqueueMessage(message)}
                              type="button"
                            >
                              Thử lại
                            </button>
                          </div>
                        ) : null}
                        <button
                          aria-label={
                            copiedMessageId === message.id
                              ? "Đã sao chép tin nhắn"
                              : "Sao chép tin nhắn"
                          }
                          className={`absolute top-2 z-10 grid size-9 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] ${
                            copiedMessageId === message.id
                              ? "text-[var(--accent)]"
                              : "text-[var(--text-secondary)] hover:text-[var(--foreground)]"
                          } transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                            isOwnMessage ? "left-[-44px]" : "right-[-44px]"
                          } ${
                            activeMessageActionsId === message.id
                              ? "pointer-events-auto opacity-100"
                              : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
                          }`}
                          onClick={(event) => {
                            event.stopPropagation();
                            void copyMessage(message);
                          }}
                          onPointerDown={(event) => event.stopPropagation()}
                          title={
                            copiedMessageId === message.id
                              ? "Đã sao chép"
                              : "Sao chép tin nhắn"
                          }
                          type="button"
                        >
                          <Icon className="size-4" name="copy" />
                        </button>
                        {wasSeen && activeConversation ? (
                          <span
                            aria-label={`Đã đọc bởi ${activeConversation.participant.display_name}`}
                            className="mr-1 mt-1"
                            role="img"
                            title={`Đã đọc bởi ${activeConversation.participant.display_name}`}
                          >
                            <ProfileAvatar
                              className="size-[18px] text-[7px] ring-1 ring-white/20"
                              profile={activeConversation.participant}
                            />
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
              {showJumpToLatest ? (
                <button
                  className="sticky bottom-3 z-10 mt-2 self-end rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-2 text-sm font-medium text-[var(--foreground)] shadow-sm hover:bg-[#383838] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  onClick={() => {
                    shouldScrollToLatestRef.current = true;
                    setShowJumpToLatest(false);
                    scrollElementToLatest(messagesEndRef.current);
                  }}
                  type="button"
                >
                  Tin nhắn mới ↓
                </button>
              ) : null}
            </div>
          </div>

          <div className="chat-composer-safe-area shrink-0 bg-[var(--surface-panel)] px-3 pt-2.5 sm:px-5 sm:pt-3">
            <form
              className="flex min-w-0 items-end gap-2"
              onSubmit={(event) => void handleSend(event)}
            >
              <div className="relative shrink-0 pb-0.5">
                <button
                  aria-expanded={isAttachmentMenuOpen}
                  aria-label="Mở tùy chọn đính kèm"
                  className="grid size-10 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)] transition-colors hover:bg-[#343434] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:size-11"
                  disabled={!activeConversation}
                  onClick={() => {
                    setIsAttachmentMenuOpen((open) => !open);
                    setIsEmojiPickerOpen(false);
                  }}
                  type="button"
                >
                  <Icon className="size-5" name="plus" />
                </button>
                {isAttachmentMenuOpen ? (
                  <div
                    aria-label="Tùy chọn đính kèm"
                    className="absolute bottom-[calc(100%+0.6rem)] left-0 z-20 w-[min(16rem,calc(100vw-1.5rem))] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 text-sm text-[var(--text-secondary)] shadow-md"
                    role="status"
                  >
                    Gửi ảnh và tệp chưa được hỗ trợ trong cuộc trò chuyện này.
                  </div>
                ) : null}
              </div>
              <div className="relative flex min-h-12 min-w-0 flex-1 items-end rounded-[26px] bg-[var(--surface-input)] px-1.5 py-1 sm:min-h-[50px] sm:px-2">
                {isEmojiPickerOpen ? (
                  <div
                    aria-label="Chọn biểu tượng cảm xúc"
                    className="absolute bottom-[calc(100%+0.65rem)] left-0 z-20 grid w-[min(19rem,calc(100vw-5rem))] grid-cols-5 gap-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-md sm:grid-cols-6"
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setIsEmojiPickerOpen(false);
                        messageInputRef.current?.focus({ preventScroll: true });
                      }
                    }}
                    role="dialog"
                  >
                    {COMPOSER_EMOJIS.map((emoji) => (
                      <button
                        aria-label={`Chèn ${emoji}`}
                        className="grid size-9 place-items-center rounded-lg text-xl transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:size-10"
                        key={emoji}
                        onClick={() => {
                          setDraft((current) => `${current}${emoji}`);
                          setIsEmojiPickerOpen(false);
                          messageInputRef.current?.focus({ preventScroll: true });
                        }}
                        type="button"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                ) : null}
                <button
                  aria-expanded={isEmojiPickerOpen}
                  aria-label="Chọn biểu tượng cảm xúc"
                  className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-white/10 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  disabled={!activeConversation}
                  onClick={() => {
                    setIsEmojiPickerOpen((open) => !open);
                    setIsAttachmentMenuOpen(false);
                  }}
                  type="button"
                >
                  <Icon className="size-[21px]" name="smile" />
                </button>
                <textarea
                  ref={messageInputRef}
                  aria-label="Soạn tin nhắn"
                  className="max-h-32 min-h-10 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-2.5 text-base leading-5 text-[var(--foreground)] outline-none placeholder:text-[var(--text-secondary)] sm:px-2.5"
                  disabled={!activeConversation}
                  maxLength={10000}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setIsEmojiPickerOpen(false);
                      setIsAttachmentMenuOpen(false);
                    }
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="Tin nhắn..."
                  rows={1}
                  value={draft}
                />
                {draft.trim() ? (
                  <button
                    aria-label="Gửi tin nhắn"
                    className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white transition-colors hover:bg-[#1f75ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:bg-[#3b3b3b] disabled:text-[#929292] sm:size-10"
                    disabled={!activeConversation}
                    onMouseDown={(event) => event.preventDefault()}
                    type="submit"
                  >
                    <Icon className="size-[17px]" name="send" />
                  </button>
                ) : null}
              </div>
            </form>
            <p
              aria-live="polite"
              className={
                pendingSendCount > 0 || copyStatus
                  ? "pt-1 text-center text-xs text-[var(--text-secondary)]"
                  : "sr-only"
              }
            >
              {pendingSendCount > 0
                ? `Đang gửi ${pendingSendCount} tin nhắn…`
                : copyStatus ?? ""}
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
