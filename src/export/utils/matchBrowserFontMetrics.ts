type SkiaCanvas = typeof import("skia-canvas");

/** Fonts that browsers on macOS make taller than they say they are. */
const TALLER_FAMILIES = ["Helvetica", "Times", "Courier"];

/** How much taller those fonts are, as a share of their height. */
const EXTRA_ASCENT = 0.15;

/** A font's size, and anything after it up to the names of its families, like a line height. */
const FONT_SIZE = /^(.*?\d(?:\.\d+)?px(?:\/\S+)?)\s+.+$/;

const PROBE_TEXT = "Hxg";

/**
 * Makes text in exports as tall as it is in browsers on macOS, where Chrome and Safari add to the
 * ascent of Helvetica, Times and Courier, so that they take up as much room as Arial, Times New
 * Roman and Courier New. Text that isn't given a font is in Helvetica there, and would otherwise be
 * higher in exports than on screen. Other fonts and other systems measure the same as before.
 */
export function matchBrowserFontMetrics({ Canvas, CanvasRenderingContext2D }: SkiaCanvas): void {
  const { prototype } = CanvasRenderingContext2D;
  if (process.platform !== "darwin" || isMatched.has(prototype)) {
    return;
  }
  isMatched.add(prototype);

  const measureText = prototype.measureText;
  const probe = new Canvas(1, 1).getContext("2d");
  const measureProbe = (font: string) => {
    probe.font = font;
    const { width, fontBoundingBoxAscent, fontBoundingBoxDescent } = measureText.call(
      probe,
      PROBE_TEXT,
    );
    return [width, fontBoundingBoxAscent, fontBoundingBoxDescent];
  };

  // A font is one of those if it measures the same as one, whichever name it was asked for by:
  // "sans-serif" is Helvetica, and so is a font that isn't installed
  const isTallerByFont = new Map<string, boolean>();
  const isTaller = (font: string): boolean => {
    let result = isTallerByFont.get(font);
    if (result === undefined) {
      const size = FONT_SIZE.exec(font)?.[1];
      const measured = measureProbe(font);
      result =
        size !== undefined &&
        TALLER_FAMILIES.some((family) =>
          measureProbe(`${size} ${family}`).every((value, i) => value === measured[i]),
        );
      isTallerByFont.set(font, result);
    }
    return result;
  };

  prototype.measureText = function (this: InstanceType<typeof CanvasRenderingContext2D>, ...args) {
    const metrics = measureText.apply(this, args);
    if (isTaller(this.font)) {
      const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = metrics;
      // Browsers round the ascent and descent first, and then what they add
      const extra = Math.floor((Math.round(ascent) + Math.round(descent)) * EXTRA_ASCENT + 0.5);
      (metrics as { fontBoundingBoxAscent: number }).fontBoundingBoxAscent = ascent + extra;
    }
    return metrics;
  } as typeof measureText;
}

/** The contexts whose measurements have been changed, so that it only happens once. */
const isMatched = new WeakSet<object>();
