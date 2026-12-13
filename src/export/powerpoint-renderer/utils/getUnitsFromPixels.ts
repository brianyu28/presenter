const POINTS_PER_INCH = 72;

/** Slightly fewer points than an inch, so that text still fits if a font renders wider. */
const FONT_POINTS_PER_INCH = 69;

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
