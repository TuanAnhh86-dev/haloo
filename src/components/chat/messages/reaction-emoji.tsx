import Image from "next/image";
import { EMOJI_CATALOG } from "@/lib/chat/reaction-emoji-catalog";
import { getOpenMojiCode } from "@/lib/chat/openmoji";

const CATALOG_EMOJIS = new Set(EMOJI_CATALOG.map((entry) => entry.emoji));

export function ReactionEmoji({ emoji, size = 24 }: { emoji: string; size?: number }) {
  if (!CATALOG_EMOJIS.has(emoji)) {
    return (
      <span aria-hidden="true" className="inline-grid shrink-0 place-items-center leading-none" style={{ width: size, height: size }}>
        {emoji}
      </span>
    );
  }

  return (
    <Image
      alt=""
      aria-hidden="true"
      className="block shrink-0 object-contain"
      draggable={false}
      height={size}
      src={`/openmoji/${getOpenMojiCode(emoji)}.svg`}
      unoptimized
      width={size}
    />
  );
}
