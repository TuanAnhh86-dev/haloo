export type AppThemeId =
  | "warm-paper"
  | "dot-notebook"
  | "lined-journal"
  | "matcha-peach"
  | "cozy-espresso"
  | "midnight-forest";

export type ChatPatternId = "plain" | "dot-grid" | "lined" | "grain";

export type ThemeColorScheme = "light" | "dark";

export type ThemeOption = {
  id: AppThemeId;
  label: string;
  description: string;
  colorScheme: ThemeColorScheme;
  suggestedPattern: ChatPatternId | null;
  preview: {
    canvas: string;
    sidebar: string;
    card: string;
    sent: string;
    accent: string;
    ink: string;
  };
};

export type PatternOption = {
  id: ChatPatternId;
  label: string;
  description: string;
};

export const DEFAULT_APP_THEME: AppThemeId = "warm-paper";
export const DEFAULT_CHAT_PATTERN: ChatPatternId = "plain";
export const THEME_STORAGE_KEY = "haloo-theme";
export const PATTERN_STORAGE_KEY = "haloo-pattern";

export const APP_THEMES: readonly ThemeOption[] = [
  {
    id: "warm-paper",
    label: "Giấy ấm",
    description: "Mặc định · Nhẹ mắt & tĩnh lặng",
    colorScheme: "light",
    suggestedPattern: null,
    preview: {
      canvas: "#F7F4ED",
      sidebar: "#EFECE3",
      card: "#FFFFFF",
      sent: "#4E6B58",
      accent: "#C98A3E",
      ink: "#262421",
    },
  },
  {
    id: "dot-notebook",
    label: "Sổ chấm bi",
    description: "Ngà sáng · Xanh mực trầm",
    colorScheme: "light",
    suggestedPattern: "dot-grid",
    preview: {
      canvas: "#FDFBF7",
      sidebar: "#F4EFE6",
      card: "#FFFFFF",
      sent: "#3A5A78",
      accent: "#C45B4B",
      ink: "#2B2825",
    },
  },
  {
    id: "lined-journal",
    label: "Nhật ký kẻ ngang",
    description: "Giấy kem · Đất nung ấm",
    colorScheme: "light",
    suggestedPattern: "lined",
    preview: {
      canvas: "#FAF5EC",
      sidebar: "#EFE7D8",
      card: "#FFFDF9",
      sent: "#B86240",
      accent: "#C79A3B",
      ink: "#2E2722",
    },
  },
  {
    id: "matcha-peach",
    label: "Matcha & Đào",
    description: "Lá xanh dịu · Đào san hô",
    colorScheme: "light",
    suggestedPattern: null,
    preview: {
      canvas: "#FCF8F3",
      sidebar: "#EDF2E8",
      card: "#FFFFFF",
      sent: "#5A7A5D",
      accent: "#DE8E6D",
      ink: "#242B24",
    },
  },
  {
    id: "cozy-espresso",
    label: "Espresso tối",
    description: "Tối ấm · Nâu rang êm dịu",
    colorScheme: "dark",
    suggestedPattern: null,
    preview: {
      canvas: "#1A1715",
      sidebar: "#221E1B",
      card: "#2B2622",
      sent: "#9E633E",
      accent: "#E0A458",
      ink: "#EDE6DD",
    },
  },
  {
    id: "midnight-forest",
    label: "Rừng đêm",
    description: "Tối sâu · Rêu trầm thư thái",
    colorScheme: "dark",
    suggestedPattern: null,
    preview: {
      canvas: "#141A18",
      sidebar: "#1B2320",
      card: "#232E2A",
      sent: "#2F5D50",
      accent: "#D8C7A8",
      ink: "#E6ECE9",
    },
  },
] as const;

export const CHAT_PATTERNS: readonly PatternOption[] = [
  {
    id: "plain",
    label: "Nền trơn",
    description: "Sạch sẽ, tối giản",
  },
  {
    id: "dot-grid",
    label: "Chấm bi",
    description: "Trang vở dot-grid nhẹ",
  },
  {
    id: "lined",
    label: "Kẻ ngang",
    description: "Dòng kẻ sổ tay dịu mắt",
  },
  {
    id: "grain",
    label: "Hạt giấy",
    description: "Vân giấy mịn tự nhiên",
  },
] as const;

const THEME_BY_ID = new Map<AppThemeId, ThemeOption>(APP_THEMES.map((item) => [item.id, item]));
const PATTERN_SET = new Set<ChatPatternId>(CHAT_PATTERNS.map((item) => item.id));

export function normalizeAppTheme(value: unknown, prefersDark = false): AppThemeId {
  if (typeof value === "string") {
    if (THEME_BY_ID.has(value as AppThemeId)) return value as AppThemeId;
    if (value === "light") return "warm-paper";
    if (value === "dark") return "cozy-espresso";
    if (value === "system") return prefersDark ? "cozy-espresso" : "warm-paper";
  }
  return DEFAULT_APP_THEME;
}

export function normalizeChatPattern(value: unknown): ChatPatternId {
  if (typeof value === "string" && PATTERN_SET.has(value as ChatPatternId)) {
    return value as ChatPatternId;
  }
  return DEFAULT_CHAT_PATTERN;
}

export function getThemeOption(theme: AppThemeId): ThemeOption {
  return THEME_BY_ID.get(theme) ?? APP_THEMES[0];
}

export function getThemeColorScheme(theme: AppThemeId): ThemeColorScheme {
  return getThemeOption(theme).colorScheme;
}

export function toRemoteThemePreference(theme: AppThemeId): "light" | "dark" {
  return getThemeColorScheme(theme);
}
