"use client";

import Image from "next/image";
import {
  useCallback,
  forwardRef,
  memo,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type CompositionEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type SyntheticEvent,
} from "react";
import { useAppSettings } from "@/hooks/use-app-settings";
import { EMOJI_CATALOG } from "@/lib/chat/reaction-emoji-catalog";
import { getOpenMojiCode, normalizeEmoji } from "@/lib/chat/openmoji";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { KeywordEffectRule } from "@/types/chat";

const catalogByEmoji = new Map(
  EMOJI_CATALOG.map((entry) => [normalizeEmoji(entry.emoji), entry]),
);
const emojiSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const MAX_MESSAGE_LENGTH = 10000;
const MAX_EMOJI_ONLY_CACHE_ENTRIES = 500;
const emojiOnlyCache = new Map<string, boolean>();

function hasEmojiInText(text: string): boolean {
  for (const { segment } of emojiSegmenter.segment(text)) {
    if (catalogByEmoji.has(normalizeEmoji(segment))) return true;
  }
  return false;
}

export function isEmojiOnlyText(text: string): boolean {
  if (!text) return false;
  const cached = emojiOnlyCache.get(text);
  if (cached !== undefined) return cached;

  let hasEmoji = false;
  let result = true;
  for (const { segment } of emojiSegmenter.segment(text)) {
    if (catalogByEmoji.has(normalizeEmoji(segment))) {
      hasEmoji = true;
    } else if (segment.trim()) {
      result = false;
      break;
    }
  }
  const finalResult = hasEmoji && result;
  if (emojiOnlyCache.size >= MAX_EMOJI_ONLY_CACHE_ENTRIES) {
    const oldestKey = emojiOnlyCache.keys().next().value;
    if (oldestKey !== undefined) emojiOnlyCache.delete(oldestKey);
  }
  emojiOnlyCache.set(text, finalResult);
  return finalResult;
}

function getNodeText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (!(node instanceof HTMLElement)) return "";
  if (node.tagName === "IMG") return node.dataset.emoji ?? "";
  if (node.tagName === "BR") return "\n";
  return Array.from(node.childNodes, getNodeText).join("");
}

function renderComposerText(element: HTMLDivElement, text: string) {
  const fragment = document.createDocumentFragment();
  for (const { segment } of emojiSegmenter.segment(text)) {
    const emoji = catalogByEmoji.get(normalizeEmoji(segment));
    if (!emoji) {
      fragment.append(document.createTextNode(segment));
      continue;
    }

    const image = document.createElement("img");
    image.alt = emoji.name;
    image.className = "inline-block select-none align-[-0.15em]";
    image.contentEditable = "false";
    image.dataset.emoji = segment;
    image.draggable = false;
    image.height = 20;
    image.src = `/openmoji/${getOpenMojiCode(emoji.emoji)}.svg`;
    image.title = emoji.name;
    image.width = 20;
    image.style.width = "1.2em";
    image.style.height = "1.2em";
    fragment.append(image);
  }
  element.replaceChildren(fragment);
}

function getNodeLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent?.length ?? 0;
  if (!(node instanceof HTMLElement)) return 0;
  if (node.tagName === "IMG") return node.dataset.emoji?.length ?? 0;
  if (node.tagName === "BR") return 1;
  return Array.from(node.childNodes, getNodeLength).reduce((total, length) => total + length, 0);
}

function findCaretPosition(
  node: Node,
  targetOffset: number,
  parent: Node | null = null,
  childIndex = 0,
): { node: Node; offset: number } | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const length = node.textContent?.length ?? 0;
    return targetOffset <= length ? { node, offset: targetOffset } : null;
  }
  if (node instanceof HTMLElement && (node.tagName === "IMG" || node.tagName === "BR")) {
    if (!parent) return null;
    return targetOffset === 0
      ? { node: parent, offset: childIndex }
      : targetOffset <= getNodeLength(node)
        ? { node: parent, offset: childIndex + 1 }
        : null;
  }

  let remaining = targetOffset;
  for (let index = 0; index < node.childNodes.length; index += 1) {
    const child = node.childNodes[index];
    const position = findCaretPosition(child, remaining, node, index);
    if (position) return position;
    remaining -= getNodeLength(child);
  }
  return remaining === 0 ? { node, offset: node.childNodes.length } : null;
}

function restoreCaret(element: HTMLDivElement, offset: number) {
  const position = findCaretPosition(element, offset);
  if (!position) return;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.setStart(position.node, position.offset);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function insertPlainText(element: HTMLDivElement, text: string) {
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  if (!range || !element.contains(range.startContainer)) {
    element.append(document.createTextNode(text));
    return;
  }
  range.deleteContents();
  const textNode = document.createTextNode(text);
  range.insertNode(textNode);
  range.setStartAfter(textNode);
  range.collapse(true);
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function mimeToExtension(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("heic")) return "heic";
  if (lower.includes("heif")) return "heif";
  if (lower.includes("svg")) return "svg";
  return "png";
}

function normalizeClipboardFile(file: File, index: number): File {
  const hasExt = /\.[a-z0-9]{2,6}$/i.test(file.name);
  if (file.name && hasExt) return file;
  const mime = file.type || "image/png";
  const ext = mimeToExtension(mime);
  return new File([file], `clipboard-${Date.now()}-${index}.${ext}`, {
    type: mime,
    lastModified: file.lastModified || Date.now(),
  });
}

function dataUrlToClipboardFile(dataUrl: string, index: number): File | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1].toLowerCase();
  try {
    const binary = atob(match[2].replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const ext = mimeToExtension(mime);
    return new File([bytes], `clipboard-${Date.now()}-${index}.${ext}`, { type: mime });
  } catch {
    return null;
  }
}

async function fetchImageUrlAsFile(url: string, index: number): Promise<File | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.size || (blob.type && !blob.type.startsWith("image/"))) return null;
    const mime = blob.type || "image/png";
    const ext = mimeToExtension(mime);
    return new File([blob], `clipboard-${Date.now()}-${index}.${ext}`, { type: mime });
  } catch {
    return null;
  }
}

function extractFilesFromDataTransfer(dataTransfer: DataTransfer | null | undefined): {
  syncFiles: File[];
  asyncImgUrls: string[];
} {
  const syncFiles: File[] = [];
  const asyncImgUrls: string[] = [];
  if (!dataTransfer) return { syncFiles, asyncImgUrls };

  const seen = new Set<string>();
  const addFile = (candidate: File | null) => {
    if (!candidate || candidate.size === 0) return;
    const normalized = normalizeClipboardFile(candidate, syncFiles.length);
    const key = `${normalized.type}:${normalized.size}:${normalized.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    syncFiles.push(normalized);
  };

  for (const file of Array.from(dataTransfer.files ?? [])) {
    addFile(file);
  }
  for (const item of Array.from(dataTransfer.items ?? [])) {
    if (item.kind === "file") {
      addFile(item.getAsFile());
    }
  }

  if (syncFiles.length === 0) {
    const html = dataTransfer.getData("text/html");
    if (html) {
      const imgSrcRegex = /<img[^>]+src=["']([^"']+)["']/gi;
      let match: RegExpExecArray | null;
      while ((match = imgSrcRegex.exec(html)) !== null) {
        const src = match[1]?.trim() ?? "";
        if (!src) continue;
        if (src.startsWith("data:image/")) {
          addFile(dataUrlToClipboardFile(src, syncFiles.length));
        } else if (src.startsWith("blob:")) {
          asyncImgUrls.push(src);
        }
      }
    }
  }

  return { syncFiles, asyncImgUrls };
}

function limitMessageLength(text: string) {
  if (text.length <= MAX_MESSAGE_LENGTH) return text;
  let result = "";
  for (const { segment } of emojiSegmenter.segment(text)) {
    if (result.length + segment.length > MAX_MESSAGE_LENGTH) break;
    result += segment;
  }
  return result;
}

export const OpenMojiComposerInput = forwardRef<
  HTMLDivElement,
  {
    draft: string;
    disabled: boolean;
    sendOnEnter?: boolean;
    onDraftChange: (draft: string) => void;
    onEscape: () => void;
    onBeforeKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => boolean;
    onPasteFiles?: (files: File[]) => void;
    onDropFiles?: (files: File[]) => void;
  }
>(function OpenMojiComposerInput(
  {
    draft,
    disabled,
    sendOnEnter = true,
    onDraftChange,
    onEscape,
    onBeforeKeyDown,
    onPasteFiles,
    onDropFiles,
  },
  forwardedRef,
) {
  useAppSettings();
  const localRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);

  const setElement = useCallback((element: HTMLDivElement | null) => {
    localRef.current = element;
    if (typeof forwardedRef === "function") forwardedRef(element);
    else if (forwardedRef) forwardedRef.current = element;
  }, [forwardedRef]);

  function flushInjectedNonEmojiImages(element: HTMLDivElement) {
    if (!onPasteFiles) return;
    const rawImgs = Array.from(element.querySelectorAll<HTMLImageElement>("img:not([data-emoji])"));
    if (rawImgs.length === 0) return;

    const syncFiles: File[] = [];
    const asyncUrls: string[] = [];
    rawImgs.forEach((img, index) => {
      const src = img.getAttribute("src")?.trim() ?? "";
      img.remove();
      if (!src) return;
      if (src.startsWith("data:image/")) {
        const parsed = dataUrlToClipboardFile(src, index);
        if (parsed) syncFiles.push(parsed);
      } else if (src.startsWith("blob:")) {
        asyncUrls.push(src);
      }
    });

    if (syncFiles.length > 0) {
      onPasteFiles(syncFiles);
    }
    if (asyncUrls.length > 0) {
      void Promise.all(asyncUrls.map((url, idx) => fetchImageUrlAsFile(url, idx))).then((resolved) => {
        const valid = resolved.filter((file): file is File => Boolean(file));
        if (valid.length > 0) onPasteFiles(valid);
      });
    }
  }

  function commitInput(event: SyntheticEvent<HTMLDivElement>) {
    const element = event.currentTarget;
    flushInjectedNonEmojiImages(element);
    const rawText = getNodeText(element);
    const nextDraft = limitMessageLength(rawText);
    const hasEmoji = hasEmojiInText(nextDraft);
    const hasImg = element.querySelector("img") !== null;

    // When there are no emojis and no <img> tags, keep the native DOM intact so that
    // IME composition (Vietnamese Telex/VNI) and typing remain completely smooth.
    if (!hasEmoji && !hasImg) {
      onDraftChange(nextDraft);
      return;
    }

    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const caretOffset = range && element.contains(range.startContainer)
      ? getNodeTextBefore(element, range.startContainer, range.startOffset).length
      : rawText.length;
    renderComposerText(element, nextDraft);
    restoreCaret(element, Math.min(caretOffset, nextDraft.length));
    onDraftChange(nextDraft);
  }

  useLayoutEffect(() => {
    const element = localRef.current;
    if (!element) return;
    const currentText = getNodeText(element);
    if (currentText === draft) return;

    if (!hasEmojiInText(draft) && !element.querySelector("img")) {
      element.textContent = draft;
      restoreCaret(element, draft.length);
      return;
    }

    renderComposerText(element, draft);
    restoreCaret(element, draft.length);
  }, [draft]);

  function handleInput(event: FormEvent<HTMLDivElement>) {
    if (isComposingRef.current) {
      onDraftChange(getNodeText(event.currentTarget));
      return;
    }
    commitInput(event);
  }

  function handleCompositionEnd(event: CompositionEvent<HTMLDivElement>) {
    isComposingRef.current = false;
    commitInput(event);
  }

  function handleBeforeInput(event: FormEvent<HTMLDivElement>) {
    if (!onPasteFiles) return;
    const native = event.nativeEvent as InputEvent & { dataTransfer?: DataTransfer | null };
    const dt = native?.dataTransfer;
    if (!dt) return;
    const { syncFiles, asyncImgUrls } = extractFilesFromDataTransfer(dt);
    if (syncFiles.length > 0 || asyncImgUrls.length > 0) {
      event.preventDefault();
      if (syncFiles.length > 0) onPasteFiles(syncFiles);
      if (asyncImgUrls.length > 0) {
        void Promise.all(asyncImgUrls.map((url, idx) => fetchImageUrlAsFile(url, idx))).then((resolved) => {
          const valid = resolved.filter((file): file is File => Boolean(file));
          if (valid.length > 0) onPasteFiles(valid);
        });
      }
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    const { syncFiles, asyncImgUrls } = extractFilesFromDataTransfer(event.clipboardData);
    const pastedText = event.clipboardData.getData("text/plain");
    if (syncFiles.length > 0 && onPasteFiles) {
      event.preventDefault();
      onPasteFiles(syncFiles);
      if (pastedText) {
        insertPlainText(event.currentTarget, pastedText);
        commitInput(event);
      }
      return;
    }
    if (asyncImgUrls.length > 0 && onPasteFiles) {
      event.preventDefault();
      void Promise.all(asyncImgUrls.map((url, idx) => fetchImageUrlAsFile(url, idx))).then((resolved) => {
        const valid = resolved.filter((file): file is File => Boolean(file));
        if (valid.length > 0) onPasteFiles(valid);
      });
      if (pastedText) {
        insertPlainText(event.currentTarget, pastedText);
        commitInput(event);
      }
      return;
    }
    event.preventDefault();
    if (!pastedText && onPasteFiles && typeof navigator !== "undefined" && navigator.clipboard?.read) {
      void navigator.clipboard
        .read()
        .then(async (clipboardItems) => {
          const readFiles: File[] = [];
          for (const item of clipboardItems) {
            const imageType = item.types.find((type) => type.startsWith("image/"));
            if (!imageType) continue;
            const blob = await item.getType(imageType);
            if (!blob.size) continue;
            readFiles.push(
              new File([blob], `clipboard-${Date.now()}-${readFiles.length}.${mimeToExtension(imageType)}`, {
                type: imageType,
              }),
            );
          }
          if (readFiles.length > 0) onPasteFiles(readFiles);
        })
        .catch(() => {});
    }
    const element = event.currentTarget;
    insertPlainText(element, pastedText);
    commitInput(event);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    const droppedFiles = Array.from(event.dataTransfer.files ?? []);
    if (droppedFiles.length > 0 && onDropFiles) {
      event.preventDefault();
      event.stopPropagation();
      onDropFiles(droppedFiles);
      return;
    }
    event.preventDefault();
    const element = event.currentTarget;
    insertPlainText(element, event.dataTransfer.getData("text/plain"));
    commitInput(event);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (onBeforeKeyDown?.(event)) return;
    if (event.key === "Escape") onEscape();
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const shouldSend = sendOnEnter ? !event.shiftKey : event.shiftKey;
    if (!shouldSend) {
      insertPlainText(event.currentTarget, "\n");
      commitInput(event);
      return;
    }
    event.currentTarget.closest("form")?.requestSubmit();
  }

  return (
    <div
      ref={setElement}
      aria-label={translateCurrentUiText("Soạn tin nhắn")}
      aria-multiline="true"
      aria-placeholder={translateCurrentUiText("Tin nhắn...")}
      className="composer-openmoji-input max-h-28 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words bg-transparent text-[var(--foreground)] outline-none empty:overflow-hidden empty:whitespace-nowrap empty:before:content-[attr(data-placeholder)] empty:before:text-[var(--text-secondary)]"
      contentEditable={!disabled}
      data-placeholder={translateCurrentUiText("Tin nhắn...")}
      onBeforeInput={handleBeforeInput}
      onCompositionEnd={handleCompositionEnd}
      onCompositionStart={() => {
        isComposingRef.current = true;
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={handleDrop}
      onInput={handleInput}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      role="textbox"
      suppressContentEditableWarning
      spellCheck
    />
  );
});

function getNodeTextBefore(root: Node, target: Node, targetOffset: number): string {
  let result = "";
  let found = false;

  function visit(node: Node): void {
    if (found) return;
    if (node === target) {
      if (node.nodeType === Node.TEXT_NODE) {
        result += node.textContent?.slice(0, targetOffset) ?? "";
      } else {
        for (let index = 0; index < Math.min(targetOffset, node.childNodes.length); index += 1) {
          result += getNodeText(node.childNodes[index]);
        }
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      result += node.textContent ?? "";
      return;
    }
    if (node instanceof HTMLElement && node.tagName === "IMG") {
      result += node.dataset.emoji ?? "";
      return;
    }
    if (node instanceof HTMLElement && node.tagName === "BR") {
      result += "\n";
      return;
    }
    for (const child of node.childNodes) {
      visit(child);
      if (found) return;
    }
  }

  visit(root);
  return result;
}

const URL_REGEX = /(https?:\/\/[^\s<>"{}|\\^`[\]]+|www\.[^\s<>"{}|\\^`[\]]+)/gi;

function renderSegmentWithEmoji(text: string, emojiScale: number, prefix: string) {
  const segments = Array.from(emojiSegmenter.segment(text), ({ segment }) => segment);
  return segments.map((segment, index) => {
    const emoji = catalogByEmoji.get(normalizeEmoji(segment));
    if (!emoji) return segment;

    return (
      <Image
        alt={segment}
        className="inline-block translate-y-[2px] select-none align-text-bottom"
        draggable={false}
        key={`${prefix}:${index}:${emoji.emoji}`}
        src={`/openmoji/${getOpenMojiCode(emoji.emoji)}.svg`}
        unoptimized
        width={20}
        height={20}
        style={{ width: `${1.2 * emojiScale}em`, height: `${1.2 * emojiScale}em` }}
      />
    );
  });
}

function escapeMentionRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderSegmentWithKeywords(
  text: string,
  emojiScale: number,
  prefix: string,
  keywordRules?: KeywordEffectRule[],
  onTriggerKeywordEffect?: (
    rule: KeywordEffectRule,
    origin: { clientX: number; clientY: number },
  ) => void,
  onSentBubble?: boolean,
) {
  if (!keywordRules || keywordRules.length === 0 || !onTriggerKeywordEffect) {
    return renderSegmentWithEmoji(text, emojiScale, prefix);
  }

  const ruleByLower = new Map<string, KeywordEffectRule>();
  const uniqueKeywords: string[] = [];
  for (const rule of keywordRules) {
    const trimmed = rule.keyword.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLocaleLowerCase("vi");
    if (ruleByLower.has(lower)) continue;
    ruleByLower.set(lower, rule);
    uniqueKeywords.push(trimmed);
  }
  if (uniqueKeywords.length === 0) {
    return renderSegmentWithEmoji(text, emojiScale, prefix);
  }

  uniqueKeywords.sort((a, b) => b.length - a.length);
  const keywordRegex = new RegExp(
    `(${uniqueKeywords.map(escapeMentionRegExp).join("|")})`,
    "giu",
  );
  const parts = text.split(keywordRegex);
  if (parts.length <= 1) {
    return renderSegmentWithEmoji(text, emojiScale, prefix);
  }

  return parts.map((part, idx) => {
    if (!part) return null;
    const matchedRule = ruleByLower.get(part.toLocaleLowerCase("vi"));
    if (matchedRule) {
      return (
        <button
          className={`inline cursor-pointer rounded px-0.5 font-semibold underline decoration-dotted underline-offset-2 transition hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
            onSentBubble
              ? "text-[var(--bubble-sent-text)] decoration-white/60"
              : "text-[var(--accent)] decoration-[var(--accent)]/60"
          }`}
          key={`${prefix}:kw:${idx}`}
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            onTriggerKeywordEffect(matchedRule, {
              clientX: rect.left + rect.width / 2,
              clientY: rect.top + rect.height / 2,
            });
          }}
          title={translateCurrentUiText("Nhấn để phát hiệu ứng")}
          type="button"
        >
          {renderSegmentWithEmoji(part, emojiScale, `${prefix}:kw:${idx}`)}
        </button>
      );
    }
    return renderSegmentWithEmoji(part, emojiScale, `${prefix}:p:${idx}`);
  });
}

function renderTextWithMentions(
  text: string,
  emojiScale: number,
  prefix: string,
  mentionNames?: string[],
  onSentBubble?: boolean,
  keywordRules?: KeywordEffectRule[],
  onTriggerKeywordEffect?: (
    rule: KeywordEffectRule,
    origin: { clientX: number; clientY: number },
  ) => void,
) {
  if (!mentionNames || mentionNames.length === 0) {
    return renderSegmentWithKeywords(
      text,
      emojiScale,
      prefix,
      keywordRules,
      onTriggerKeywordEffect,
      onSentBubble,
    );
  }
  const sortedNames = [...new Set(mentionNames.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (sortedNames.length === 0) {
    return renderSegmentWithKeywords(
      text,
      emojiScale,
      prefix,
      keywordRules,
      onTriggerKeywordEffect,
      onSentBubble,
    );
  }
  const mentionRegex = new RegExp(
    `(@(?:${sortedNames.map(escapeMentionRegExp).join("|")}))(?=$|[\\s.,!?:;\\)\\]}\"'\\n])`,
    "giu",
  );
  const parts = text.split(mentionRegex);
  if (parts.length <= 1) {
    return renderSegmentWithKeywords(
      text,
      emojiScale,
      prefix,
      keywordRules,
      onTriggerKeywordEffect,
      onSentBubble,
    );
  }
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith("@") && sortedNames.some((n) => part.slice(1).toLowerCase() === n.toLowerCase())) {
      return (
        <span
          className={`inline rounded px-1 py-px font-semibold ${
            onSentBubble
              ? "bg-white/20 text-[var(--bubble-sent-text)]"
              : "bg-[var(--accent)]/15 text-[var(--accent)]"
          }`}
          key={`${prefix}:m:${idx}`}
        >
          {part}
        </span>
      );
    }
    return (
      <span key={`${prefix}:s:${idx}`}>
        {renderSegmentWithKeywords(
          part,
          emojiScale,
          `${prefix}:${idx}`,
          keywordRules,
          onTriggerKeywordEffect,
          onSentBubble,
        )}
      </span>
    );
  });
}

export const OpenMojiText = memo(function OpenMojiText({
  text,
  enlargeEmojiOnly = false,
  mentionNames,
  onSentBubble = false,
  keywordRules,
  onTriggerKeywordEffect,
}: {
  text: string;
  enlargeEmojiOnly?: boolean;
  mentionNames?: string[];
  onSentBubble?: boolean;
  keywordRules?: KeywordEffectRule[];
  onTriggerKeywordEffect?: (
    rule: KeywordEffectRule,
    origin: { clientX: number; clientY: number },
  ) => void;
}) {
  const isEmojiOnly = isEmojiOnlyText(text);
  const emojiScale = enlargeEmojiOnly
    ? isEmojiOnly ? 2.25 : 1.5
    : 1;

  // Split text by URLs to render clickable links
  const elements: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const regex = new RegExp(URL_REGEX);

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const plainText = text.slice(lastIndex, match.index);
      elements.push(
        <span key={`txt-${lastIndex}`}>
          {renderTextWithMentions(
            plainText,
            emojiScale,
            `t-${lastIndex}`,
            mentionNames,
            onSentBubble,
            keywordRules,
            onTriggerKeywordEffect,
          )}
        </span>,
      );
    }
    const rawUrl = match[0];
    const href = rawUrl.startsWith("http://") || rawUrl.startsWith("https://")
      ? rawUrl
      : `https://${rawUrl}`;

    elements.push(
      <a
        className="underline underline-offset-2 break-all text-blue-400 hover:text-blue-300 transition-colors"
        href={href}
        key={`lnk-${match.index}`}
        onClick={(event) => event.stopPropagation()}
        rel="noopener noreferrer"
        target="_blank"
        title={rawUrl}
      >
        {rawUrl}
      </a>,
    );
    lastIndex = match.index + rawUrl.length;
  }

  if (lastIndex < text.length) {
    const trailingText = text.slice(lastIndex);
    elements.push(
      <span key={`txt-${lastIndex}`}>
        {renderTextWithMentions(
          trailingText,
          emojiScale,
          `t-${lastIndex}`,
          mentionNames,
          onSentBubble,
          keywordRules,
          onTriggerKeywordEffect,
        )}
      </span>,
    );
  }

  return elements.length > 0 ? <>{elements}</> : null;
});
