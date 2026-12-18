import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ChatMessage, PollSummary } from "@/types/chat";

export async function fetchConversationPolls(
  client: SupabaseBrowserClient,
  conversationId: string,
  messageIds?: string[],
): Promise<Map<string, PollSummary>> {
  const { data, error } = await client.rpc("get_conversation_polls", {
    p_conversation_id: conversationId,
    p_message_ids: messageIds && messageIds.length > 0 ? messageIds : null,
  });
  if (error || !Array.isArray(data)) {
    return new Map();
  }
  const byMessageId = new Map<string, PollSummary>();
  for (const item of data as PollSummary[]) {
    if (item && typeof item.message_id === "string") {
      byMessageId.set(item.message_id, item);
    }
  }
  return byMessageId;
}

export async function createPollMessage(
  client: SupabaseBrowserClient,
  conversationId: string,
  question: string,
  options: string[],
  allowMultiple: boolean,
  isAnonymous: boolean,
  expiresAt: string | null = null,
): Promise<{ message: ChatMessage; poll: PollSummary }> {
  const clientMessageId = crypto.randomUUID();
  const baseParams = {
    p_conversation_id: conversationId,
    p_client_message_id: clientMessageId,
    p_question: question.trim(),
    p_options: options.map((opt) => opt.trim()).filter(Boolean),
    p_allow_multiple: allowMultiple,
    p_is_anonymous: isAnonymous,
  };

  let { data, error } = await client.rpc("create_poll_message", {
    ...baseParams,
    p_expires_at: expiresAt,
  });

  if (error && (error.code === "42883" || error.code === "PGRST202") && !expiresAt) {
    const legacy = await client.rpc("create_poll_message", baseParams);
    data = legacy.data;
    error = legacy.error;
  }

  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") {
      throw new Error(
        expiresAt
          ? "Cơ sở dữ liệu chưa cập nhật thời hạn bình chọn. Hãy chạy migration mới."
          : "Cơ sở dữ liệu chưa cập nhật tính năng bình chọn. Hãy chạy migration mới.",
      );
    }
    throw error;
  }

  const payload = (data ?? {}) as { message?: ChatMessage; poll?: PollSummary };
  if (!payload.message || !payload.poll) {
    throw new Error("Không thể tạo cuộc bình chọn.");
  }
  return {
    message: { ...payload.message, poll: payload.poll },
    poll: payload.poll,
  };
}

export async function togglePollVote(
  client: SupabaseBrowserClient,
  pollId: string,
  optionId: string,
): Promise<PollSummary> {
  const { data, error } = await client.rpc("toggle_poll_vote", {
    p_poll_id: pollId,
    p_option_id: optionId,
  });
  if (error) throw error;
  return data as PollSummary;
}

export async function closePoll(
  client: SupabaseBrowserClient,
  pollId: string,
): Promise<PollSummary> {
  const { data, error } = await client.rpc("close_poll", {
    p_poll_id: pollId,
  });
  if (error) throw error;
  return data as PollSummary;
}
