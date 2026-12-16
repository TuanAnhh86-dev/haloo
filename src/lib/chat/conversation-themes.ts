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
    label: "Mặc định",
    description: "Theo bảng màu chủ đề đang dùng",
    bubbleColor: "var(--message-outgoing)",
    accentColor: "var(--accent)",
  },
  {
    id: "purple",
    label: "Tím lavender",
    description: "Êm dịu · Cổ điển",
    bubbleColor: "#694D96",
    accentColor: "#B396E8",
  },
  {
    id: "green",
    label: "Xanh lá trầm",
    description: "Tươi mới · Cân bằng",
    bubbleColor: "#2E6B50",
    accentColor: "#6DC79B",
  },
  {
    id: "orange",
    label: "Cam đất nung",
    description: "Ấm áp · Mộc mạc",
    bubbleColor: "#A65A2A",
    accentColor: "#EAA564",
  },
  {
    id: "pink",
    label: "Hồng hoa khô",
    description: "Nhẹ nhàng · Tinh tế",
    bubbleColor: "#A6486E",
    accentColor: "#EA93B5",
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
