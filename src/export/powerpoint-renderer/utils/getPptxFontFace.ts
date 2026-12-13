const FONT_BY_GENERIC_FAMILY: Record<string, string> = {
  "sans-serif": "Arial",
  serif: "Times New Roman",
  monospace: "Courier New",
};

/** Gets the first font from a CSS font family, since PowerPoint only accepts a single font. */
export function getPptxFontFace(fontFamily: string): string {
  const [firstFamily = ""] = fontFamily.split(",");
  const name = firstFamily.trim().replace(/^["']|["']$/g, "");
  return FONT_BY_GENERIC_FAMILY[name] ?? name;
}
