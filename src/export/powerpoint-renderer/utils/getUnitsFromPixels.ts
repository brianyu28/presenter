const POINTS_PER_INCH = 72;

/** Slightly fewer points than an inch, so that text still fits if a font renders wider. */
const FONT_POINTS_PER_INCH = 69;

/** Size of text in PowerPoint relative to its size on the slide. */
export const PPTX_FONT_SCALE = FONT_POINTS_PER_INCH / POINTS_PER_INCH;

export function getInchesFromPixels(pixels: number, pixelsPerInch: number): number {
  return pixels / pixelsPerInch;
}

/** Gets the width of a line, in points, from its width in pixels. */
export function getPointsFromPixels(pixels: number, pixelsPerInch: number): number {
  return getInchesFromPixels(pixels, pixelsPerInch) * POINTS_PER_INCH;
}

export function getPptxFontSizeFromPixels(pixels: number, pixelsPerInch: number): number {
  return getInchesFromPixels(pixels, pixelsPerInch) * FONT_POINTS_PER_INCH;
}
