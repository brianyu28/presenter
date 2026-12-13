const CHARACTER_BY_ENTITY: Record<string, string> = {
  amp: "&",
  apos: "'",
  bull: "•",
  copy: "©",
  gt: ">",
  hellip: "…",
  larr: "←",
  lt: "<",
  mdash: "—",
  middot: "·",
  nbsp: " ",
  ndash: "–",
  quot: '"',
  rarr: "→",
  times: "×",
};

/** Replaces HTML entities like `&amp;`, which Markdown allows within text. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (entity, decimal, hex, name) => {
    if (name !== undefined) {
      return CHARACTER_BY_ENTITY[name] ?? entity;
    }
    const codePoint = decimal !== undefined ? parseInt(decimal, 10) : parseInt(hex, 16);
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
  });
}
