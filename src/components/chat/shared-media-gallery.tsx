"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { isVideoAttachment, useAttachmentUrl } from "@/components/chat/messages/attachment-view";
import { useAppSettings } from "@/hooks/use-app-settings";
import { formatMediaDuration } from "@/lib/chat/chat-utils";
import { getCloudinaryVideoUrls } from "@/lib/chat/cloudinary";
import type { ChatAttachment } from "@/types/chat";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export type SharedMediaItem = {
  attachment: ChatAttachment;
  messageId: string;
  createdAt: string;
};

type MediaFilter = "all" | "image" | "video";

const MEDIA_PAGE_SIZE = 18;

function formatMonthGroupTitle(
  dateValue: string,
  currentYear: number,
  language: "vi" | "en",
): { key: string; title: string } {
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) {
    return { key: "unknown", title: language === "en" ? "Recent" : "Gần đây" };
  }
  const year = parsed.getFullYear();
  const month = parsed.getMonth() + 1;
  if (language === "en") {
    const label = new Intl.DateTimeFormat("en-US", {
      month: "long",
      ...(year !== currentYear ? { year: "numeric" } : {}),
    }).format(parsed);
    return {
      key: `${year}-${String(month).padStart(2, "0")}`,
      title: label,
    };
  }
  return {
    key: `${year}-${String(month).padStart(2, "0")}`,
    title: year === currentYear ? `Tháng ${month}` : `Tháng ${month} năm ${year}`,
  };
}

function SharedMediaTile({
  item,
  onSelect,
}: {
  item: SharedMediaItem;
  onSelect: (item: SharedMediaItem) => void;
}) {
  const { attachment } = item;
  const isVideo = isVideoAttachment(attachment);
  const { url, isLoading, loadError } = useAttachmentUrl(attachment, true);
  const cloudinaryMedia = useMemo(
    () => (url && isVideo ? getCloudinaryVideoUrls(url) : null),
    [isVideo, url],
  );

  return (
    <button
      aria-label={isVideo ? `${translateCurrentUiText("Xem video")} ${attachment.file_name}` : `${translateCurrentUiText("Xem ảnh")} ${attachment.file_name}`}
      className="group relative aspect-square w-full overflow-hidden rounded-lg bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      onClick={() => onSelect(item)}
      title={attachment.file_name}
      type="button"
    >
      {url ? (
        isVideo ? (
          cloudinaryMedia?.isCloudinary && cloudinaryMedia.posterUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt={attachment.file_name}
              className="size-full object-cover transition-transform duration-150 group-hover:scale-105"
              loading="lazy"
              src={cloudinaryMedia.posterUrl}
            />
          ) : (
            <video
              aria-hidden="true"
              className="size-full object-cover transition-transform duration-150 group-hover:scale-105"
              muted
              playsInline
              preload="metadata"
              src={url.includes("#") ? url : `${url}#t=0.001`}
            />
          )
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt={attachment.file_name}
            className="size-full object-cover transition-transform duration-150 group-hover:scale-105"
            loading="lazy"
            src={url}
          />
        )
      ) : (
        <span className="grid size-full place-items-center text-[11px] text-[var(--text-secondary)]">
          {loadError ? "Lỗi" : isLoading ? "…" : ""}
        </span>
      )}

      {isVideo ? (
        <span className="pointer-events-none absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white">
          <Icon className="size-2.5" name="play" />
          {typeof attachment.duration_seconds === "number" && attachment.duration_seconds > 0 ? (
            <span>{formatMediaDuration(attachment.duration_seconds)}</span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
}

export function SharedMediaGallery({
  items,
  onOpenAttachment,
  onNavigateToMessage,
}: {
  items: SharedMediaItem[];
  onOpenAttachment?: (attachment: ChatAttachment) => void;
  onNavigateToMessage: (messageId: string) => void;
}) {
  const imageCount = useMemo(
    () => items.filter(({ attachment }) => !isVideoAttachment(attachment)).length,
    [items],
  );
  const videoCount = useMemo(
    () => items.filter(({ attachment }) => isVideoAttachment(attachment)).length,
    [items],
  );

  const appSettings = useAppSettings();
  const [filter, setFilter] = useState<MediaFilter>(() =>
    imageCount === 0 && videoCount > 0 ? "video" : "image",
  );
  const [visibleCount, setVisibleCount] = useState(MEDIA_PAGE_SIZE);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const filteredItems = useMemo(() => {
    const matched = items.filter(({ attachment }) => {
      const isVideo = isVideoAttachment(attachment);
      if (filter === "image") return !isVideo;
      if (filter === "video") return isVideo;
      return true;
    });
    return [...matched].sort((a, b) => {
      const timeA = Date.parse(a.attachment.created_at ?? a.createdAt) || 0;
      const timeB = Date.parse(b.attachment.created_at ?? b.createdAt) || 0;
      return timeB - timeA;
    });
  }, [filter, items]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );
  const hasMore = visibleCount < filteredItems.length;

  useEffect(() => {
    if (!hasMore) return;
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;

    let timer: number | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setIsLoadingMore(true);
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          setVisibleCount((current) => current + MEDIA_PAGE_SIZE);
          setIsLoadingMore(false);
        }, 220);
      },
      { rootMargin: "100px" },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [hasMore, visibleCount, filter]);

  const groupedSections = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const groups: Array<{ key: string; title: string; items: SharedMediaItem[] }> = [];
    const groupByKey = new Map<string, { key: string; title: string; items: SharedMediaItem[] }>();
    for (const item of visibleItems) {
      const timestamp = item.attachment.created_at ?? item.createdAt;
      const { key, title } = formatMonthGroupTitle(timestamp, currentYear, appSettings.language);
      let group = groupByKey.get(key);
      if (!group) {
        group = { key, title, items: [] };
        groupByKey.set(key, group);
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  }, [appSettings.language, visibleItems]);

  function toggleFilter(target: "image" | "video") {
    setVisibleCount(MEDIA_PAGE_SIZE);
    setIsLoadingMore(false);
    setFilter((current) => (current === target ? "all" : target));
  }

  return (
    <div className="space-y-3">
      <div aria-label={translateCurrentUiText("Lọc loại phương tiện")} className="flex shrink-0 items-center gap-2" role="group">
        <button
          aria-pressed={filter === "image"}
          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
            filter === "image"
              ? "bg-[var(--accent-strong)] text-[var(--accent-foreground)]"
              : "bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          }`}
          onClick={() => toggleFilter("image")}
          type="button"
        >
          {translateCurrentUiText("Ảnh")}{imageCount > 0 ? ` (${imageCount})` : ""}
        </button>
        <button
          aria-pressed={filter === "video"}
          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
            filter === "video"
              ? "bg-[var(--accent-strong)] text-[var(--accent-foreground)]"
              : "bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          }`}
          onClick={() => toggleFilter("video")}
          type="button"
        >
          {translateCurrentUiText("Video")}{videoCount > 0 ? ` (${videoCount})` : ""}
        </button>
      </div>

      {groupedSections.length > 0 ? (
        <div className="space-y-4">
          {groupedSections.map((group) => (
            <section aria-label={group.title} className="space-y-2" key={group.key}>
              <h4 className="text-xs font-semibold text-[var(--text-secondary)]">{group.title}</h4>
              <div className="grid grid-cols-3 gap-1.5">
                {group.items.map((item) => (
                  <SharedMediaTile
                    item={item}
                    key={`${item.messageId}:${item.attachment.id}`}
                    onSelect={(selected) => {
                      if (onOpenAttachment) {
                        onOpenAttachment(selected.attachment);
                      } else {
                        onNavigateToMessage(selected.messageId);
                      }
                    }}
                  />
                ))}
              </div>
            </section>
          ))}
          {hasMore ? (
            <div className="flex items-center justify-center py-2" ref={sentinelRef}>
              <span
                aria-label={translateCurrentUiText(isLoadingMore ? "Đang tải thêm phương tiện" : "Cuộn để xem thêm")}
                className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]"
                role="status"
              >
                <span className={`size-1.5 rounded-full bg-current ${isLoadingMore ? "animate-pulse" : "opacity-60"}`} />
                <span className={`size-1.5 rounded-full bg-current ${isLoadingMore ? "animate-pulse [animation-delay:150ms]" : "opacity-60"}`} />
                <span className={`size-1.5 rounded-full bg-current ${isLoadingMore ? "animate-pulse [animation-delay:300ms]" : "opacity-60"}`} />
              </span>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="px-2 py-4 text-center text-xs text-[var(--text-secondary)]">
          {filter === "image"
            ? translateCurrentUiText("Chưa có ảnh nào được chia sẻ.")
            : filter === "video"
              ? translateCurrentUiText("Chưa có video nào được chia sẻ.")
              : translateCurrentUiText("Chưa có file phương tiện nào được chia sẻ.")}
        </p>
      )}
    </div>
  );
}
