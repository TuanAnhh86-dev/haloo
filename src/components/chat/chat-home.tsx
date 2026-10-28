"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { BrandMark } from "@/components/brand/brand-mark";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseConfig, SUPABASE_CONFIG_ERROR } from "@/lib/supabase/config";

type IconName =
  | "chat"
  | "people"
  | "archive"
  | "search"
  | "compose"
  | "phone"
  | "video"
  | "info"
  | "mic"
  | "image"
  | "sticker"
  | "smile"
  | "send"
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
  body: string;
  created_at: string;
};

type RealtimeStatus = "idle" | "connecting" | "connected" | "error";

type SupabaseBrowserClient = NonNullable<ReturnType<typeof createClient>>;

type UserProfile = {
  id: string;
  username: string | null;
  display_name: string;
  avatar_url: string | null;
};

const icons: Record<IconName, ReactNode> = {
  chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" /></>,
  people: <><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.8M17 14a4.5 4.5 0 0 1 3.5 4.4" /></>,
  archive: <><path d="M4 5h16v4H4zM6 9v11h12V9M10 13h4" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
  compose: <><path d="M13 5H5v14h14v-8" /><path d="m11 13 8.5-8.5a2.1 2.1 0 0 1 3 3L14 16l-4 1 1-4Z" /></>,
  phone: <path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 2a14 14 0 0 1-8-8l2-2-2-5Z" />,
  video: <><rect x="3" y="6" width="13" height="12" rx="3" /><path d="m16 10 5-3v10l-5-3" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9" r="1.5" /><path d="m21 15-5-5L5 20" /></>,
  sticker: <><rect x="3" y="3" width="18" height="18" rx="5" /><path d="M14 21v-5a2 2 0 0 1 2-2h5M8 10h.01M12 10h.01" /></>,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8 14s1.3 2 4 2 4-2 4-2M9 9h.01M15 9h.01" /></>,
  send: <><path d="m21 3-7.2 18-3.8-7-7-3.8L21 3Z" /><path d="M10 14 21 3" /></>,
  back: <><path d="m15 18-6-6 6-6" /><path d="M9 12h11" /></>,
};

function sortMessages(messages: ChatMessage[]) {
  return [...messages].sort(
    (first, second) =>
      first.created_at.localeCompare(second.created_at) || first.id.localeCompare(second.id),
  );
}

function mergeConversationMessages(
  current: ChatMessage[],
  incoming: ChatMessage[],
  conversationId: string,
) {
  const byId = new Map<string, ChatMessage>();

  for (const message of current) {
    if (message.conversation_id === conversationId) byId.set(message.id, message);
  }
  for (const message of incoming) {
    if (message.conversation_id === conversationId) byId.set(message.id, message);
  }

  return sortMessages([...byId.values()]);
}

async function fetchRecentMessages(supabase: SupabaseBrowserClient, conversationId: string) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_id, body, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(100);

  return {
    messages: error ? [] : sortMessages((data ?? []) as ChatMessage[]),
    error,
  };
}

async function fetchDeliveredMessageIds(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  currentUserId: string,
) {
  const { data, error } = await supabase
    .from("message_receipts")
    .select("message_id")
    .eq("conversation_id", conversationId)
    .neq("user_id", currentUserId);

  return {
    messageIds: error ? [] : (data ?? []).map((receipt) => receipt.message_id as string),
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

async function markMessagesDelivered(
  supabase: SupabaseBrowserClient,
  messages: ChatMessage[],
  conversationId: string,
  currentUserId: string,
) {
  const receipts = messages
    .filter((message) => message.sender_id && message.sender_id !== currentUserId)
    .map((message) => ({
      message_id: message.id,
      conversation_id: conversationId,
      user_id: currentUserId,
    }));

  if (receipts.length === 0) return;

  await supabase
    .from("message_receipts")
    .upsert(receipts, { onConflict: "message_id,user_id", ignoreDuplicates: true });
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
    <Image
      alt={delivered ? "Đã nhận" : "Đã gửi"}
      className="size-[17px] shrink-0 object-contain mix-blend-multiply"
      height={20}
      src={delivered ? "/status-double.png?v=2" : "/status-single.png?v=2"}
      unoptimized
      width={20}
    />
  );
}

function shouldShowMessageTime(messages: ChatMessage[], index: number) {
  const message = messages[index];
  const nextMessage = messages[index + 1];
  if (!nextMessage || nextMessage.sender_id !== message.sender_id) return true;

  const gap = Date.parse(nextMessage.created_at) - Date.parse(message.created_at);
  return gap >= 60 * 60 * 1000;
}

function RoundAction({ name, label }: { name: IconName; label: string }) {
  return (
    <button
      aria-label={label}
      className="grid size-10 place-items-center rounded-full text-[#aaa9ba] transition hover:bg-[#30264b] hover:text-[#5ce0d3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#aa91ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#121729]"
      type="button"
    >
      <Icon className="size-[19px]" name={name} />
    </button>
  );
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
    <span className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-[#2bcde0] to-[#825cff] font-semibold text-white ${className}`}>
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
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isThreadOpen, setIsThreadOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [deliveredMessageIds, setDeliveredMessageIds] = useState<Set<string>>(() => new Set());
  const [recipientLastReadAt, setRecipientLastReadAt] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>("idle");
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [openingUserId, setOpeningUserId] = useState<string | null>(null);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLInputElement>(null);
  const sendButtonRef = useRef<HTMLButtonElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef<string | null>(null);
  const activeConversation =
    conversations.find((conversation) => conversation.id === activeId) ?? null;
  const activeRecipientId = activeConversation?.participant.id ?? null;
  const normalizedSearch = search.trim();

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
            typeof row.created_at !== "string"
          ) {
            return;
          }

          const incomingMessage: ChatMessage = {
            id: row.id,
            conversation_id: row.conversation_id,
            sender_id: row.sender_id as string | null,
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
  }, [currentUserId]);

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

      const { messages: recentMessages, error } = await fetchRecentMessages(client, conversationId);

      if (!isActive) return;

      if (error) {
        setMessageError("Không tải được lịch sử tin nhắn. Vui lòng thử mở lại đoạn chat.");
        setMessages([]);
        setIsLoadingMessages(false);
        return;
      }

      setMessages((current) =>
        mergeConversationMessages(current, recentMessages, conversationId),
      );
      const [receiptResult, readResult] = await Promise.all([
        fetchDeliveredMessageIds(client, conversationId, userId),
        fetchRecipientReadAt(client, conversationId, recipientId),
      ]);
      if (!isActive) return;
      setDeliveredMessageIds((current) => new Set([...current, ...receiptResult.messageIds]));
      setRecipientLastReadAt(readResult.lastReadAt);
      void markMessagesDelivered(client, recentMessages, conversationId, userId);
      setMessageError(null);
      setIsLoadingMessages(false);

      if (isThreadOpen) {
        await client
          .from("conversation_members")
          .update({
            last_read_at:
              recentMessages[recentMessages.length - 1]?.created_at ?? new Date().toISOString(),
          })
          .eq("conversation_id", conversationId)
          .eq("user_id", userId);
      }
    }

    void loadMessages();
    return () => {
      isActive = false;
    };
  }, [activeId, currentUserId, activeRecipientId, isThreadOpen]);

  useEffect(() => {
    if (!activeId || !currentUserId || !activeRecipientId) return;
    const conversationId = activeId;
    const userId = currentUserId;
    const recipientId = activeRecipientId;

    let isActive = true;
    const maybeClient = createClient();
    if (!maybeClient) return;
    const client: SupabaseBrowserClient = maybeClient;

    async function syncRecentMessages() {
      const [messageResult, receiptResult] = await Promise.all([
        fetchRecentMessages(client, conversationId),
        fetchDeliveredMessageIds(client, conversationId, userId),
      ]);
      const { messages: recentMessages, error } = messageResult;
      if (!isActive || error) return;
      setMessages((current) =>
        mergeConversationMessages(current, recentMessages, conversationId),
      );
      if (!receiptResult.error) {
        setDeliveredMessageIds((current) =>
          new Set([...current, ...receiptResult.messageIds]),
        );
      }
      void markMessagesDelivered(client, recentMessages, conversationId, userId);
      if (isThreadOpen) {
        void client
          .from("conversation_members")
          .update({
            last_read_at:
              recentMessages[recentMessages.length - 1]?.created_at ?? new Date().toISOString(),
          })
          .eq("conversation_id", conversationId)
          .eq("user_id", userId);
      }
    }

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
            (row.sender_id !== null && typeof row.sender_id !== "string")
          ) {
            return;
          }

          const incomingMessage: ChatMessage = {
            id: row.id,
            conversation_id: conversationId,
            sender_id: row.sender_id as string | null,
            body: row.body,
            created_at: row.created_at,
          };

          setMessages((current) =>
            mergeConversationMessages(current, [incomingMessage], conversationId),
          );
          setConversations((current) => {
            const existing = current.find((conversation) => conversation.id === conversationId);
            if (!existing) return current;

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
            void markMessagesDelivered(client, [incomingMessage], conversationId, userId);
            if (isThreadOpen) {
              void client
                .from("conversation_members")
                .update({ last_read_at: incomingMessage.created_at })
                .eq("conversation_id", conversationId)
                .eq("user_id", userId);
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
            const next = new Set(current);
            next.add(row.message_id as string);
            return next;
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
          void syncRecentMessages();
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
      void client.removeChannel(channel);
    };
  }, [activeId, currentUserId, activeRecipientId, isThreadOpen]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  useEffect(() => {
    if (activeId && isThreadOpen) messageInputRef.current?.focus();
  }, [activeId, isThreadOpen]);

  function openConversation(id: string) {
    if (activeId === id) {
      setIsThreadOpen(true);
      return;
    }
    activeIdRef.current = id;
    setActiveId(id);
    setDeliveredMessageIds(new Set());
    setRecipientLastReadAt(null);
    setRealtimeStatus("connecting");
    setConversationError(null);
    setMessageError(null);
    setMessages([]);
    setIsLoadingMessages(true);
    setDraft("");
    setIsThreadOpen(true);
  }

  function startNewConversation() {
    setSearch("");
    setConversationError(null);
    setIsThreadOpen(false);
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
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
      activeIdRef.current = data;
      setMessages([]);
      setDeliveredMessageIds(new Set());
      setRecipientLastReadAt(null);
      setMessageError(null);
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

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!activeId || !currentUserId || !body || isSending) return;
    const conversationId = activeId;
    const client = createClient();
    if (!client) {
      setMessageError(SUPABASE_CONFIG_ERROR);
      return;
    }

    setIsSending(true);
    setMessageError(null);
    const { data, error } = await client
      .from("messages")
      .insert({
        conversation_id: conversationId,
        sender_id: currentUserId,
        body,
      })
      .select("id, conversation_id, sender_id, body, created_at")
      .single();

    if (error || !data) {
      if (activeIdRef.current === conversationId) {
        setMessageError("Tin nhắn chưa gửi được. Nội dung vẫn được giữ lại để bạn thử lại.");
      }
      setIsSending(false);
      return;
    }

    const sentMessage = data as ChatMessage;
    if (activeIdRef.current === conversationId) {
      setMessages((current) =>
        mergeConversationMessages(current, [sentMessage], conversationId),
      );
      setDraft("");
      window.requestAnimationFrame(() => {
        if (activeIdRef.current !== conversationId) return;
        messageInputRef.current?.blur();
        sendButtonRef.current?.blur();
      });
    }
    setIsSending(false);
    setConversations((current) => {
      const existing = current.find((conversation) => conversation.id === conversationId);
      if (!existing) return current;
      return [
        { ...existing, lastMessage: sentMessage.body, lastMessageAt: sentMessage.created_at },
        ...current.filter((conversation) => conversation.id !== conversationId),
      ];
    });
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
            message.sender_id === currentUserId &&
            Date.parse(message.created_at) <= recipientReadTimestamp,
        )?.id ?? null;

  return (
    <main className="relative isolate h-dvh overflow-hidden bg-[#0b0e18] p-0 text-[#f4f2f8] md:p-3 lg:p-4">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_12%_8%,rgba(140,96,255,0.27),transparent_34%),radial-gradient(ellipse_at_86%_92%,rgba(36,213,226,0.18),transparent_32%)]"
      />

      <div className="relative mx-auto flex h-full max-w-[1920px] gap-0 md:gap-3">
        <aside className="hidden w-[68px] shrink-0 flex-col items-center justify-between rounded-[24px] border border-white/[0.08] bg-[#151927]/95 py-4 shadow-[0_20px_70px_rgba(0,0,0,0.25)] md:flex">
          <div className="flex flex-col items-center gap-4">
            <Link aria-label="Haloo trang chủ" className="mb-1 block rounded-2xl p-1" href="/">
              <BrandMark className="size-10 object-contain" />
            </Link>
            <button
              aria-label="Đoạn chat"
              className="relative grid size-11 place-items-center rounded-[17px] bg-[#29213f] text-[#e5d9ff] shadow-[inset_0_0_0_1px_rgba(171,137,255,0.2),0_6px_18px_rgba(0,0,0,0.24)]"
              type="button"
            >
              <Icon className="size-[21px]" name="chat" />
              <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-[#44dfd0] ring-2 ring-[#29213f]" />
            </button>
            <button aria-label="Danh bạ" className="grid size-11 place-items-center rounded-[17px] text-[#8e91a2] transition hover:bg-white/[0.06] hover:text-[#44dfd0]" type="button">
              <Icon className="size-[21px]" name="people" />
            </button>
            <button aria-label="Đã lưu" className="grid size-11 place-items-center rounded-[17px] text-[#8e91a2] transition hover:bg-white/[0.06] hover:text-[#44dfd0]" type="button">
              <Icon className="size-[21px]" name="archive" />
            </button>
          </div>

          <Link
            aria-label="Tài khoản"
            className="grid size-10 place-items-center rounded-full border border-[#8064d9]/50 bg-[#29213f] text-xs font-semibold text-[#e6dcff]"
            href="/account"
          >
            {currentProfile ? (
              <ProfileAvatar className="size-10 text-xs" profile={currentProfile} />
            ) : (
              "…"
            )}
          </Link>
        </aside>

        <section
          className={`${isThreadOpen ? "hidden" : "flex"} w-full shrink-0 flex-col border-white/[0.08] bg-[#151927]/95 md:flex md:w-[320px] md:rounded-[24px] md:border lg:w-[350px]`}
        >
          <header className="flex h-[84px] shrink-0 items-center justify-between px-5 sm:px-6">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#57d8e7]">
                HALOO MESSENGER
              </p>
              <h1 className="mt-1 text-[26px] font-bold tracking-[-0.045em] text-[#f5f3ff]">
                Đoạn chat
              </h1>
            </div>
            <button
              aria-label="Tạo chat mới"
              className="grid size-10 place-items-center rounded-full bg-[#7959f5] text-white transition hover:bg-[#9278ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c6b8ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#151925]"
              onClick={startNewConversation}
              title="Tạo chat mới"
              type="button"
            >
              <Icon className="size-[18px]" name="compose" />
            </button>
          </header>

          <div className="px-4 pb-4 sm:px-5">
            <label className="flex h-11 items-center gap-3 rounded-[15px] border border-[#414a6b] bg-[#222a46] px-3.5 text-[#c3c6d8] transition focus-within:border-[#a48cff] focus-within:ring-4 focus-within:ring-[#8d70ff]/25">
              <Icon className="size-[18px] shrink-0 text-[#65e6e2]" name="search" />
              <input
                ref={searchInputRef}
                aria-label="Tìm người dùng"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-[#b9bdd2]"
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
                placeholder="Tìm kiếm người dùng "
                value={search}
              />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 sm:px-2.5">
            {normalizedSearch ? (
              <>
                <div className="mb-2 flex items-center justify-between px-3 pt-1">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[#9293a4]">
                    Người dùng
                  </span>
                  <span className="rounded-md bg-[#29213f] px-1.5 py-0.5 text-[10px] text-[#d0bdff]">
                    {searchResults.length}
                  </span>
                </div>
                {Array.from(normalizedSearch).length < 2 ? (
                  <p className="px-3 py-4 text-xs leading-5 text-[#a9a8b8]">
                    Nhập ít nhất 2 ký tự để tìm người dùng.
                  </p>
                ) : null}
                {Array.from(normalizedSearch).length >= 2 && isLoadingProfile ? (
                  <p className="px-3 py-4 text-xs text-[#a9a8b8]">Đang tải tài khoản…</p>
                ) : null}
                {Array.from(normalizedSearch).length >= 2 && !isLoadingProfile && !currentUserId ? (
                  <p className="px-3 py-4 text-xs leading-5 text-[#ffd2dc]" role="alert">
                    {profileError ?? "Cần đăng nhập để tìm người dùng."}
                  </p>
                ) : null}
                {isSearching ? (
                  <p className="px-3 py-4 text-xs text-[#a9a8b8]">Đang tìm…</p>
                ) : null}
                {searchError ? (
                  <p className="mx-2 my-3 rounded-xl border border-[#7f4a5a] bg-[#351f2a] px-3 py-2 text-xs leading-5 text-[#ffd2dc]" role="alert">
                    {searchError}
                  </p>
                ) : null}
                {currentUserId && !isSearching && !searchError && Array.from(normalizedSearch).length >= 2 && searchResults.length === 0 ? (
                  <p className="px-3 py-4 text-xs leading-5 text-[#a9a8b8]">
                    Không tìm thấy người dùng phù hợp.
                  </p>
                ) : null}
                <div className="space-y-1">
                  {searchResults.map((profile) => (
                    <button
                      className="flex min-h-[68px] w-full items-center gap-3 rounded-[17px] border border-transparent px-3 text-left transition hover:border-[#493b70] hover:bg-[#211d32] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#b39aff] disabled:cursor-wait disabled:opacity-60"
                      disabled={openingUserId !== null}
                      key={profile.id}
                      onClick={() => void openDirectConversation(profile)}
                      type="button"
                    >
                      <ProfileAvatar className="size-11 text-sm" profile={profile} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-[#f2efff]">
                          {profile.display_name}
                        </span>
                        <span className="mt-1 block truncate text-[11px] text-[#b7b0c9]">
                          {profile.username ? `@${profile.username}` : "Người dùng Haloo"}
                        </span>
                      </span>
                      <span className="text-[10px] text-[#a9a2bd]">
                        {openingUserId === profile.id ? "Đang mở…" : "Nhắn tin"}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between px-3 pt-1">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[#9293a4]">
                    Gần đây
                  </span>
                  <span className="rounded-md bg-[#29213f] px-1.5 py-0.5 text-[10px] text-[#d0bdff]">
                    {conversations.length}
                  </span>
                </div>
                <div className="space-y-1">
                  {conversations.map((conversation) => (
                    <button
                      aria-pressed={activeId === conversation.id}
                      className={`flex min-h-[70px] w-full items-center gap-3 rounded-[17px] border px-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#b39aff] ${
                        activeId === conversation.id
                          ? "border-[#7561b4] bg-[#29213f]"
                          : "border-transparent hover:border-[#493b70] hover:bg-[#211d32]"
                      }`}
                      key={conversation.id}
                      onClick={() => openConversation(conversation.id)}
                      type="button"
                    >
                      <ProfileAvatar className="size-11 text-sm" profile={conversation.participant} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-[#f2efff]">
                          {conversation.participant.display_name}
                        </span>
                        <span className="mt-1 block truncate text-[11px] text-[#b7b0c9]">
                          {conversation.lastMessage}
                        </span>
                      </span>
                    </button>
                  ))}
                  {isLoadingConversations && conversations.length === 0 ? (
                    <p className="px-3 py-5 text-xs leading-5 text-[#a9a8b8]">
                      Đang tải đoạn chat…
                    </p>
                  ) : null}
                  {conversationListError ? (
                    <p className="mx-2 my-3 rounded-xl border border-[#7f4a5a] bg-[#351f2a] px-3 py-2 text-xs leading-5 text-[#ffd2dc]" role="alert">
                      {conversationListError}
                    </p>
                  ) : null}
                  {!isLoadingConversations && !conversationListError && conversations.length === 0 ? (
                    <p className="px-3 py-5 text-xs leading-5 text-[#a9a8b8]">
                      Chưa có đoạn chat. Tìm tên hoặc username để bắt đầu.
                    </p>
                  ) : null}
                </div>
              </>
            )}
            {conversationError ? (
              <p className="mx-2 my-3 rounded-xl border border-[#7f4a5a] bg-[#351f2a] px-3 py-2 text-xs leading-5 text-[#ffd2dc]" role="alert">
                {conversationError}
              </p>
            ) : null}
          </div>

          <footer className="flex items-center gap-2.5 border-t border-white/[0.06] px-5 py-3.5">
            <span className="size-1.5 rounded-full bg-[#4dded0]" />
            <p className="text-[10px] text-[#9892a6]">
              {profileError ?? (currentProfile ? `Đăng nhập: ${currentProfile.display_name}` : "Đang tải hồ sơ…")}
            </p>
          </footer>
        </section>

        <section
          className={`${isThreadOpen ? "flex" : "hidden"} min-w-0 flex-1 flex-col overflow-hidden border border-[#494263] bg-[#12182a] shadow-[0_24px_80px_rgba(0,0,0,0.3)] md:flex md:rounded-[24px]`}
        >
          <header className="flex h-[76px] shrink-0 items-center justify-between border-b border-[#363957] bg-[#19213a] px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                aria-label="Quay lại danh sách"
                className="grid size-9 shrink-0 place-items-center rounded-full text-[#aaa8ba] transition hover:bg-[#2b2943] hover:text-[#a6f5f0] md:hidden"
                onClick={() => setIsThreadOpen(false)}
                type="button"
              >
                <Icon className="size-5" name="back" />
              </button>
              {activeConversation ? (
                <ProfileAvatar className="size-11 text-sm ring-2 ring-[#4bded1]/40" profile={activeConversation.participant} />
              ) : (
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[#29213f] text-[#aaa8ba]">
                  <Icon className="size-5" name="chat" />
                </span>
              )}
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold text-[#f3f0ff] sm:text-[15px]">
                  {activeConversation?.participant.display_name ?? "Đoạn chat"}
                </span>
                <span className="mt-0.5 block truncate text-[10px] text-[#aaa8ba]">
                  {activeConversation?.participant.username
                    ? `@${activeConversation.participant.username}`
                    : activeConversation
                      ? " "
                      : "Tìm người dùng để bắt đầu trò chuyện"}
                </span>
                {activeConversation ? (
                  <span
                    className={`mt-1 flex items-center gap-1.5 text-[10px] ${
                      realtimeStatus === "connected"
                        ? "text-[#83e5c2]"
                        : realtimeStatus === "error"
                          ? "text-[#ffb2bd]"
                          : "text-[#aaa8ba]"
                    }`}
                    role="status"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${
                        realtimeStatus === "connected"
                          ? "bg-[#62d7ad]"
                          : realtimeStatus === "error"
                            ? "bg-[#f27b8e]"
                            : "bg-[#aaa8ba]"
                      }`}
                    />
                    {realtimeStatus === "connected"
                      ? "Đang hoạt động"
                      : realtimeStatus === "error"
                        ? "Lỗi kết nối "
                        : "Đang kết nối ..."}
                  </span>
                ) : null}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
              <RoundAction label="Gọi thoại" name="phone" />
              <RoundAction label="Gọi video" name="video" />
              <RoundAction label="Thông tin đoạn chat" name="info" />
            </div>
          </header>

          <div className="chat-scrollbar-hidden relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-[#1d1e20] px-3 py-5 sm:px-6 sm:py-7">
            <div className="mx-0 flex w-full flex-1 flex-col justify-end gap-1.5">
              {messageError ? (
                <p className="mb-2 rounded-xl border border-[#7f4a5a] bg-[#351f2a] px-4 py-3 text-xs leading-5 text-[#ffd2dc]" role="alert">
                  {messageError}
                </p>
              ) : null}
              {isLoadingMessages ? (
                <p className="my-auto text-center text-sm text-[#b1afc1]" role="status">
                  Đang tải lịch sử tin nhắn…
                </p>
              ) : null}
              {!isLoadingMessages && !messageError && messages.length === 0 ? (
                <div className="my-auto grid place-items-center px-6 py-12 text-center">
                  <div className="relative grid size-[68px] place-items-center rounded-[23px] border border-[#8d78d6]/70 bg-[#302851] shadow-[0_12px_38px_rgba(0,0,0,0.28)]">
                    <Icon className="size-7 text-[#d0c0ff]" name="chat" />
                  </div>
                  <p className="mt-5 text-[15px] font-semibold tracking-[-0.02em] text-[#f1efff]">
                    {activeConversation ? "Chưa có tin nhắn" : "Chọn người để bắt đầu"}
                  </p>
                  <p className="mt-2 text-[11px] leading-5 text-[#b1afc1]">
                    {activeConversation
                      ? "Gửi lời chào đầu tiên nhé. Tin nhắn sẽ được lưu vào cuộc trò chuyện này."
                      : "Tìm tên hoặc username ở cột bên trái."}
                  </p>
                </div>
              ) : null}
              {messages.map((message, index) => {
                const isOwnMessage = message.sender_id === currentUserId;
                const previousMessage = messages[index - 1];
                const showIncomingAvatar =
                  !isOwnMessage &&
                  (index === 0 || previousMessage?.sender_id === currentUserId);
                const wasDelivered = deliveredMessageIds.has(message.id);
                const wasSeen = seenMessageId === message.id;
                const showMessageTime = shouldShowMessageTime(messages, index);

                return (
                  <div
                    className={`flex w-full items-end gap-2 ${isOwnMessage ? "justify-end" : "justify-start"}`}
                    key={message.id}
                  >
                    {!isOwnMessage && activeConversation ? (
                      showIncomingAvatar ? (
                        <ProfileAvatar
                          className="mb-0.5 size-8 text-[10px] ring-1 ring-white/10"
                          profile={activeConversation.participant}
                        />
                      ) : (
                        <span aria-hidden="true" className="size-8 shrink-0" />
                      )
                    ) : null}
                    <div className={`flex min-w-0 max-w-[82%] flex-col sm:max-w-[72%] ${isOwnMessage ? "items-end" : "items-start"}`}>
                      <div
                        className={`rounded-[20px] px-4 py-2.5 ${
                          isOwnMessage
                            ? "rounded-br-[7px] bg-[#2864e8] text-white"
                            : "rounded-bl-[7px] bg-[#383a3e] text-[#f4f4f5]"
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words text-[14px] leading-[1.45]">
                          {message.body}
                        </p>
                        {showMessageTime ? (
                          <p className={`mt-1.5 text-left text-[12px] leading-4 ${isOwnMessage ? "text-white/70" : "text-white/60"}`}>
                            {new Date(message.created_at).toLocaleTimeString("vi-VN", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </p>
                        ) : null}
                      </div>
                      {showMessageTime && isOwnMessage ? (
                        <div className={`mt-1 flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] shadow-sm ${wasDelivered ? "border-[#b9f0df] bg-[#dcfff2] text-[#276254]" : "border-[#d4c6ff] bg-[#eee8ff] text-[#554485]"}`}>
                          <MessageDeliveryIcon delivered={wasDelivered} />
                          <span>{wasDelivered ? "Đã nhận" : "Đã gửi"}</span>
                        </div>
                      ) : null}
                      {wasSeen && activeConversation ? (
                        <span aria-label="Đã xem" className="mr-1 mt-1" title="Đã xem">
                          <ProfileAvatar
                            className="size-[18px] text-[7px] ring-1 ring-white/20"
                            profile={activeConversation.participant}
                          />
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>
          </div>

          <div className="shrink-0 border-t border-[#363957] bg-[#19213a] px-3 pb-2 pt-2 sm:px-5 sm:pb-3">
            <form
              className="flex min-h-[45px] items-center gap-1.5 rounded-[17px] border border-[#495376] bg-[#252d4b] p-1 transition focus-within:border-[#ad96ff] focus-within:ring-4 focus-within:ring-[#8d70ff]/20 sm:gap-2 sm:rounded-full sm:px-1.5"
              onSubmit={(event) => void handleSend(event)}
            >
              <input
                ref={messageInputRef}
                aria-label="Soạn tin nhắn"
                className="min-w-0 flex-1 bg-transparent px-3 text-[12px] text-white outline-none placeholder:text-[#a3a5ba]"
                disabled={!activeConversation || isLoadingMessages || isSending}
                maxLength={10000}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Aa"
                value={draft}
              />
              <button
                ref={sendButtonRef}
                aria-label="Gửi tin nhắn"
                className="grid size-[29px] shrink-0 place-items-center rounded-[12px] bg-[#875fff] text-white transition hover:bg-[#9a7aff] disabled:cursor-not-allowed disabled:opacity-40 sm:rounded-full"
                disabled={!draft.trim() || !activeConversation || isLoadingMessages || isSending}
                type="submit"
              >
                <Icon className="size-[14px]" name="send" />
              </button>
            </form>
            <p className="mt-1 text-center text-[9px] text-[#9696a7]" aria-live="polite">
              {isSending ? "Đang gửi tin nhắn…" : " "}
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
