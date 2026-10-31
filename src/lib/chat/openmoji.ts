export function getOpenMojiCode(emoji: string) {
  return Array.from(emoji)
    .map((character) => character.codePointAt(0))
    .filter((codePoint): codePoint is number => codePoint !== undefined && codePoint !== 0xfe0f)
    .map((codePoint) => codePoint.toString(16).toUpperCase())
    .join("-");
}

export function normalizeEmoji(emoji: string) {
  return emoji.replace(/\uFE0F/g, "");
}
