import { useSyncExternalStore } from "react";
import type { MessageReaction } from "@/lib/chat/message-action-service";

const EMPTY: MessageReaction[] = [];
const reactionsByMessage = new Map<string, MessageReaction[]>();
const conversationByMessage = new Map<string, string>();
const listenersByMessage = new Map<string, Set<() => void>>();

function sameReactionSet(first: MessageReaction[], second: MessageReaction[]) {
  if (first.length !== second.length) return false;
  const byId = new Map(first.map((reaction) => [reaction.id, reaction]));
  return second.every((reaction) => {
    const previous = byId.get(reaction.id);
    return previous?.user_id === reaction.user_id &&
      previous.reaction_emoji === reaction.reaction_emoji &&
      previous.profile?.display_name === reaction.profile?.display_name &&
      previous.profile?.avatar_url === reaction.profile?.avatar_url;
  });
}

function emit(messageId: string) {
  listenersByMessage.get(messageId)?.forEach((listener) => listener());
}

function setMessageReactions(messageId: string, conversationId: string, reactions: MessageReaction[]) {
  const current = reactionsByMessage.get(messageId) ?? EMPTY;
  if (sameReactionSet(current, reactions)) {
    if (reactions.length) conversationByMessage.set(messageId, conversationId);
    else conversationByMessage.delete(messageId);
    return;
  }
  if (reactions.length) {
    conversationByMessage.set(messageId, conversationId);
    reactionsByMessage.set(messageId, reactions);
  } else {
    conversationByMessage.delete(messageId);
    reactionsByMessage.delete(messageId);
  }
  emit(messageId);
}

export function replaceConversationReactions(conversationId: string, reactions: MessageReaction[]) {
  const grouped = new Map<string, MessageReaction[]>();
  for (const reaction of reactions) {
    const messageReactions = grouped.get(reaction.message_id) ?? [];
    messageReactions.push(reaction);
    grouped.set(reaction.message_id, messageReactions);
  }
  const affectedMessageIds = new Set([
    ...[...conversationByMessage.entries()]
      .filter(([, id]) => id === conversationId)
      .map(([messageId]) => messageId),
    ...grouped.keys(),
  ]);
  for (const messageId of affectedMessageIds) {
    setMessageReactions(messageId, conversationId, grouped.get(messageId) ?? EMPTY);
  }
}

export function updateMessageReactions(
  messageId: string,
  conversationId: string,
  update: (current: MessageReaction[]) => MessageReaction[],
) {
  setMessageReactions(messageId, conversationId, update(reactionsByMessage.get(messageId) ?? EMPTY));
}

export function getMessageReactions(messageId: string) {
  return reactionsByMessage.get(messageId) ?? EMPTY;
}

export function useMessageReactions(messageId: string) {
  return useSyncExternalStore(
    (listener) => {
      const listeners = listenersByMessage.get(messageId) ?? new Set<() => void>();
      listeners.add(listener);
      listenersByMessage.set(messageId, listeners);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) listenersByMessage.delete(messageId);
      };
    },
    () => getMessageReactions(messageId),
    () => EMPTY,
  );
}
