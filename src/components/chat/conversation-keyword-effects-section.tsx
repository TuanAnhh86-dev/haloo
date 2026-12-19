"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import {
  DEFAULT_KEYWORD_RULES,
  KEYWORD_EFFECT_OPTIONS,
  getEffectiveKeywordRules,
  saveConversationKeywordEffects,
} from "@/lib/chat/keyword-effects";
import {
  EMOJI_CATEGORIES,
  searchEmojiCatalog,
  type EmojiCategoryId,
} from "@/lib/chat/reaction-emoji-catalog";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { createClient } from "@/lib/supabase/client";
import type {
  ConversationKeywordEffectsConfig,
  KeywordEffectRule,
  KeywordEffectType,
} from "@/types/chat";

export function ConversationKeywordEffectsSection({
  conversationId,
  currentUserId,
  config,
  onConfigUpdated,
}: {
  conversationId: string;
  currentUserId: string | null;
  config: ConversationKeywordEffectsConfig | null;
  onConfigUpdated: (next: ConversationKeywordEffectsConfig) => void;
}) {
  const [newKeyword, setNewKeyword] = useState("");
  const [newEffect, setNewEffect] = useState<KeywordEffectType>("confetti");
  const [newIcon, setNewIcon] = useState("🎉");
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [isIconPickerOpen, setIsIconPickerOpen] = useState(false);
  const [emojiSearch, setEmojiSearch] = useState("");
  const [emojiCategory, setEmojiCategory] = useState<EmojiCategoryId | "All">("All");
  const iconPickerContainerRef = useRef<HTMLDivElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const filteredEmojis = useMemo(
    () => searchEmojiCatalog(emojiSearch, emojiCategory),
    [emojiCategory, emojiSearch],
  );

  useEffect(() => {
    if (!isIconPickerOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        iconPickerContainerRef.current &&
        !iconPickerContainerRef.current.contains(event.target as Node)
      ) {
        setIsIconPickerOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsIconPickerOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isIconPickerOpen]);

  const isEnabled = config ? config.enabled : true;
  const rules = getEffectiveKeywordRules(config);

  async function persist(nextEnabled: boolean, nextRules: KeywordEffectRule[]) {
    const client = createClient();
    if (!client) {
      setSaveError("Chưa kết nối được Supabase.");
      return false;
    }
    setIsSaving(true);
    setSaveError(null);
    try {
      const result = await saveConversationKeywordEffects(client, {
        conversation_id: conversationId,
        enabled: nextEnabled,
        rules: nextRules,
        updated_by: currentUserId,
      });
      if (result.error) {
        setSaveError(result.error);
        return false;
      }
      if (result.config) {
        onConfigUpdated(result.config);
      }
      return true;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : translateCurrentUiText("Không thể lưu thay đổi."));
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  async function handleAddOrUpdateRule() {
    const trimmed = newKeyword.trim();
    if (!trimmed || isSaving) return;

    const normalizedLower = trimmed.toLocaleLowerCase("vi");
    let nextRules: KeywordEffectRule[];

    if (editingRuleId) {
      nextRules = rules.map((item) =>
        item.id === editingRuleId
          ? { ...item, keyword: trimmed.slice(0, 60), effect: newEffect, icon: newIcon }
          : item,
      );
    } else {
      const existingIndex = rules.findIndex(
        (item) => item.keyword.trim().toLocaleLowerCase("vi") === normalizedLower,
      );
      if (existingIndex >= 0) {
        nextRules = rules.map((item, idx) =>
          idx === existingIndex ? { ...item, effect: newEffect, icon: newIcon } : item,
        );
      } else {
        const newRule: KeywordEffectRule = {
          id:
            typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
              ? crypto.randomUUID()
              : `kw-${Date.now()}`,
          keyword: trimmed.slice(0, 60),
          effect: newEffect,
          icon: newIcon,
        };
        nextRules = [...rules, newRule];
      }
    }

    const ok = await persist(isEnabled, nextRules);
    if (ok) {
      setNewKeyword("");
      setEditingRuleId(null);
      setNewIcon("🎉");
    }
  }

  return (
    <div className="mt-2 border-t border-[var(--border-subtle)] pt-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--accent)]">
            <Icon className="size-4" name="sparkles" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--foreground)]">
              <LocalizedText text="Hiệu ứng từ khóa" />
            </p>
            <p className="text-[11px] text-[var(--text-secondary)]">
              <LocalizedText text="Chạy hiệu ứng khi nhắn từ khóa phù hợp" />
            </p>
          </div>
        </div>
        <button
          aria-checked={isEnabled}
          aria-label={translateCurrentUiText("Bật hoặc tắt hiệu ứng từ khóa")}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50 ${
            isEnabled ? "bg-[var(--accent)]" : "bg-[var(--surface-hover)]"
          }`}
          disabled={isSaving}
          onClick={() => void persist(!isEnabled, rules)}
          role="switch"
          type="button"
        >
          <span
            className={`pointer-events-none inline-block size-4 rounded-full bg-white shadow transition-transform ${
              isEnabled ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
      </div>

      <div className="mt-3 space-y-2 rounded-xl bg-[var(--surface-elevated)]/55 p-2.5">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            aria-label={translateCurrentUiText("Nhập từ khóa hiệu ứng")}
            className="min-w-0 flex-1 rounded-lg bg-[var(--surface-input)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            disabled={isSaving}
            maxLength={60}
            onChange={(event) => setNewKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void handleAddOrUpdateRule();
              } else if (event.key === "Escape" && editingRuleId) {
                setEditingRuleId(null);
                setNewKeyword("");
              }
            }}
            placeholder={translateCurrentUiText("VD: chúc mừng, sinh nhật...")}
            value={newKeyword}
          />
          <select
            aria-label={translateCurrentUiText("Loại hiệu ứng")}
            className="rounded-lg bg-[var(--surface-input)] px-2 py-1.5 text-xs text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            disabled={isSaving}
            onChange={(event) => setNewEffect(event.target.value as KeywordEffectType)}
            value={newEffect}
          >
            {KEYWORD_EFFECT_OPTIONS.map((opt) => (
              <option key={opt.type} value={opt.type}>
                {translateCurrentUiText(opt.label)}
              </option>
            ))}
          </select>
          <div className="relative shrink-0" ref={iconPickerContainerRef}>
            <button
              aria-expanded={isIconPickerOpen}
              aria-label={translateCurrentUiText("Chọn biểu tượng cảm xúc")}
              className="grid size-9 place-items-center rounded-lg bg-[var(--surface-input)] text-lg outline-none hover:bg-[var(--surface-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
              disabled={isSaving}
              onClick={() => setIsIconPickerOpen((value) => !value)}
              type="button"
            >
              {newIcon}
            </button>
            {isIconPickerOpen ? (
              <div
                aria-label={translateCurrentUiText("Bảng biểu tượng cảm xúc")}
                className="absolute right-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2.5 shadow-2xl"
                role="dialog"
              >
                <input
                  aria-label={translateCurrentUiText("Tìm biểu tượng cảm xúc")}
                  className="mb-2 w-full rounded-lg bg-[var(--surface-input)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  onChange={(event) => setEmojiSearch(event.target.value)}
                  placeholder={translateCurrentUiText("Tìm cảm xúc...")}
                  type="search"
                  value={emojiSearch}
                />
                <div className="chat-scrollbar mb-2 flex gap-1 overflow-x-auto pb-1">
                  <button
                    className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors ${
                      emojiCategory === "All"
                        ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                        : "bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--foreground)]"
                    }`}
                    onClick={() => setEmojiCategory("All")}
                    type="button"
                  >
                    <LocalizedText text="Tất cả" />
                  </button>
                  {EMOJI_CATEGORIES.map((category) => (
                    <button
                      className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors ${
                        emojiCategory === category
                          ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                          : "bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--foreground)]"
                      }`}
                      key={category}
                      onClick={() => setEmojiCategory(category)}
                      type="button"
                    >
                      {translateCurrentUiText(category)}
                    </button>
                  ))}
                </div>
                <div className="chat-scrollbar grid max-h-44 grid-cols-7 gap-1 overflow-y-auto" role="group">
                  {filteredEmojis.length === 0 ? (
                    <p className="col-span-7 py-3 text-center text-[11px] text-[var(--text-muted)]">
                      <LocalizedText text="Không tìm thấy biểu tượng phù hợp." />
                    </p>
                  ) : (
                    filteredEmojis.map((entry) => (
                      <button
                        aria-label={entry.name}
                        aria-pressed={newIcon === entry.emoji}
                        className={`grid size-7 place-items-center rounded-md text-base transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                          newIcon === entry.emoji ? "bg-[var(--active-surface)] ring-1 ring-[var(--accent)]" : ""
                        }`}
                        key={`${entry.category}:${entry.emoji}`}
                        onClick={() => {
                          setNewIcon(entry.emoji);
                          setIsIconPickerOpen(false);
                        }}
                        title={entry.name}
                        type="button"
                      >
                        {entry.emoji}
                      </button>
                    ))
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          {editingRuleId ? (
            <button
              className="rounded-lg px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
              onClick={() => {
                setEditingRuleId(null);
                setNewKeyword("");
              }}
              type="button"
            >
              <LocalizedText text="Hủy sửa" />
            </button>
          ) : (
            <button
              className="rounded-lg px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
              disabled={isSaving}
              onClick={() => void persist(isEnabled, DEFAULT_KEYWORD_RULES)}
              type="button"
            >
              <LocalizedText text="Mặc định" />
            </button>
          )}
          <button
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-foreground)] transition-opacity hover:brightness-110 disabled:opacity-50"
            disabled={isSaving || !newKeyword.trim()}
            onClick={() => void handleAddOrUpdateRule()}
            type="button"
          >
            <Icon className="size-3.5" name={editingRuleId ? "check" : "plus"} />
            <LocalizedText text={editingRuleId ? "Cập nhật" : "Thêm từ khóa"} />
          </button>
        </div>

        {saveError ? (
          <p className="text-[11px] text-[var(--status-error)]" role="alert">
            {saveError}
          </p>
        ) : null}

        <div className="max-h-44 space-y-1 overflow-y-auto pt-1">
          {rules.length === 0 ? (
            <p className="py-2 text-center text-[11px] text-[var(--text-muted)]">
              <LocalizedText text="Chưa có từ khóa nào." />
            </p>
          ) : (
            rules.map((rule) => {
              const effectLabel =
                KEYWORD_EFFECT_OPTIONS.find((item) => item.type === rule.effect)?.label ??
                rule.effect;
              return (
                <div
                  className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface-panel)] px-2.5 py-1.5 text-xs"
                  key={rule.id}
                >
                  <button
                    className="min-w-0 flex-1 text-left focus-visible:outline-none"
                    onClick={() => {
                      setEditingRuleId(rule.id);
                      setNewKeyword(rule.keyword);
                      setNewEffect(rule.effect === "snow" ? "snow" : "confetti");
                      setNewIcon(rule.icon ?? (rule.effect === "snow" ? "❄️" : "🎉"));
                    }}
                    title={translateCurrentUiText("Nhấn để sửa")}
                    type="button"
                  >
                    <span className="block truncate font-medium text-[var(--foreground)]">
                      <span className="mr-1.5" aria-hidden="true">{rule.icon ?? "🎉"}</span>{rule.keyword}
                    </span>
                    <span className="block text-[10px] text-[var(--text-secondary)]">
                      <LocalizedText text={effectLabel} />
                    </span>
                  </button>
                  <button
                    aria-label={translateCurrentUiText("Xóa từ khóa")}
                    className="grid size-6 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                    disabled={isSaving}
                    onClick={() => {
                      const nextRules = rules.filter((item) => item.id !== rule.id);
                      if (editingRuleId === rule.id) {
                        setEditingRuleId(null);
                        setNewKeyword("");
                      }
                      void persist(isEnabled, nextRules);
                    }}
                    type="button"
                  >
                    <Icon className="size-3.5" name="trash" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
