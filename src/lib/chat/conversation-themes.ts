import type { ConversationPreferences } from "@/types/chat";

export type ConversationThemeId = ConversationPreferences["theme"];

export type ConversationThemeOption = {
  id: ConversationThemeId;
  label: string;
  description: string;
  bubbleColor: string;
  accentColor: string;
};

export const CONVERSATION_THEMES: readonly ConversationThemeOption[] = [
  {
    id: "blue",
    label: "Xanh dương",
    description: "Mặc định · Dịu mắt",
    bubbleColor: "#285b90",
    accentColor: "#5d9bff",
  },
  {
    id: "purple",
    label: "Tím",
    description: "Hiện đại · Nổi bật",
    bubbleColor: "#6946c7",
    accentColor: "#9b7bf0",
  },
  {
    id: "green",
    label: "Xanh lá",
    description: "Tươi mới · Cân bằng",
    bubbleColor: "#1d754f",
    accentColor: "#3fc488",
  },
  {
    id: "orange",
    label: "Cam",
    description: "Ấm áp · Năng động",
    bubbleColor: "#b35d18",
    accentColor: "#ef984e",
  },
  {
    id: "pink",
    label: "Hồng",
    description: "Nhẹ nhàng · Cá tính",
    bubbleColor: "#b84277",
    accentColor: "#eb7cb0",
  },
] as const;

const CONVERSATION_THEME_BY_ID = new Map<ConversationThemeId, ConversationThemeOption>(
  CONVERSATION_THEMES.map((theme) => [theme.id, theme]),
);

export function normalizeConversationTheme(value: unknown): ConversationThemeId {
  if (typeof value === "string" && CONVERSATION_THEME_BY_ID.has(value as ConversationThemeId)) {
    return value as ConversationThemeId;
  }
  return "blue";
}

export function getConversationTheme(value: unknown): ConversationThemeOption {
  const normalized = normalizeConversationTheme(value);
  return CONVERSATION_THEME_BY_ID.get(normalized) ?? CONVERSATION_THEMES[0];
}
