import Image from "next/image";
import { EMOJI_CATALOG } from "@/lib/chat/reaction-emoji-catalog";

const OPENMOJI_FILES: Record<string, string> = {
  "😀": "1F600",
  "😃": "1F603",
  "😄": "1F604",
  "😁": "1F601",
  "😊": "1F60A",
  "😍": "1F60D",
  "🥰": "1F970",
  "😘": "1F618",
  "👍": "1F44D",
  "❤️": "2764",
  "😂": "1F602",
  "🤣": "1F923",
  "😉": "1F609",
  "😎": "1F60E",
  "😭": "1F62D",
  "🥹": "1F979",
  "😅": "1F605",
  "🤔": "1F914",
  "👎": "1F44E",
  "👏": "1F44F",
  "🙏": "1F64F",
  "🎉": "1F389",
  "🔥": "1F525",
  "✨": "2728",
  "😮": "1F62E",
  "😢": "1F622",
  "😡": "1F621",
};
const CATALOG_EMOJIS = new Set(EMOJI_CATALOG.map((entry) => entry.emoji));

function getOpenMojiCode(emoji: string) {
  return Array.from(emoji)
    .map((character) => character.codePointAt(0)!)
    .filter((codePoint) => codePoint !== 0xfe0f)
    .map((codePoint) => codePoint.toString(16).toUpperCase())
    .join("-");
}

export function ReactionEmoji({ emoji, size = 24 }: { emoji: string; size?: number }) {
  const file = OPENMOJI_FILES[emoji] ?? (CATALOG_EMOJIS.has(emoji) ? getOpenMojiCode(emoji) : null);
  if (!file) {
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
      src={`/openmoji/${file}.svg`}
      unoptimized
      width={size}
    />
  );
}
