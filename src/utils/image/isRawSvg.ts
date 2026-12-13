/** Whether an image's source is SVG markup, rather than a path or URL. */
export function isRawSvg(source: string): boolean {
  return source.includes("</svg>");
}
