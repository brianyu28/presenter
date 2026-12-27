import { getDrawingVersion } from "../../../../computed/drawingVersion";
import { Contour, getLine, mapContour } from "../../../../morph/contours";
import { Position } from "../../../../types/Position";
import { Size } from "../../../../types/Size";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { createScratchCanvas } from "../createScratchCanvas";
import { traceContours } from "./traceContours";

/** How large text is traced, in pixels, which its size is brought into the range of. */
const MIN_TRACED_SIZE = 120;
const MAX_TRACED_SIZE = 320;

/** Empty pixels around what's traced, so that outlines don't reach the edge. */
const PADDING = 4;

/** How many pieces of text to keep the outlines of. */
const MAX_KEPT = 2000;

/** Scripts whose words go from right to left, or that have no spaces to split at. */
const UNSPLIT_TEXT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

type SetStyle = (context: CanvasRenderingContext2D) => void;

const kept = new Map<string, readonly Contour[] | null>();

/**
 * Returns the outlines of the letters in some text, for each word, measured from where the text is
 * drawn. Browsers don't say what the shapes of letters are, so they're traced from a picture of the
 * text, which works with any font. Returns `null` for text that isn't one color, like emoji, or if
 * the browser doesn't let pages see what they've drawn.
 */
export function getTextContours(
  text: string,
  target: UnifiedCanvasContext,
  setStyle: SetStyle,
): Contour[][] | null {
  const { context } = target;
  context.save();
  context.resetTransform();
  setStyle(context);
  const { textAlign, textBaseline } = context;
  // Words are found from the left, wherever the text goes
  const { actualBoundingBoxLeft } = context.measureText(text);
  context.textAlign = "left";
  const offset = context.measureText(text).actualBoundingBoxLeft - actualBoundingBoxLeft;
  const words = UNSPLIT_TEXT.test(text)
    ? [{ word: text, x: 0 }]
    : [...text.matchAll(/\S+/g)].map(({ 0: word, index }) => ({
        word,
        x: context.measureText(text.slice(0, index)).width,
      }));
  const { font, letterSpacing } = context;
  const { fontVariant, textRendering } = context as unknown as Record<string, unknown>;
  context.restore();

  // Text can look different once a font has loaded
  const style = [
    getDrawingVersion(),
    font,
    letterSpacing,
    textBaseline,
    fontVariant,
    textRendering,
  ];
  const contours: Contour[][] = [];
  for (const { word, x } of words) {
    const key = JSON.stringify([target.type, word, ...style]);
    let traced = kept.get(key);
    if (traced === undefined) {
      traced = traceWord(word, target, (scratch) => {
        setStyle(scratch);
        scratch.textAlign = "left";
      });
      if (kept.size >= MAX_KEPT) {
        kept.delete(kept.keys().next().value!);
      }
      kept.set(key, traced);
    }
    if (traced === null) {
      return null;
    }
    const isShifted = textAlign !== "left" || x !== 0;
    const move = ({ x: pointX, y }: Position) => ({ x: pointX + x + offset, y });
    contours.push(isShifted ? traced.map((contour) => mapContour(contour, move)) : [...traced]);
  }
  return contours;
}

function traceWord(word: string, target: UnifiedCanvasContext, setStyle: SetStyle) {
  const measuring = createScratchCanvas(target, Size({ width: 1, height: 1 })).getContext("2d");
  if (measuring === null) {
    return null;
  }
  setStyle(measuring);
  const fontSize = Number(/([\d.]+)px/.exec(measuring.font)?.[1] ?? 100);
  const tracedSize = Math.min(MAX_TRACED_SIZE, Math.max(MIN_TRACED_SIZE, fontSize * 1.5));
  const scale = tracedSize / fontSize;
  const {
    actualBoundingBoxAscent: ascent,
    actualBoundingBoxDescent: descent,
    actualBoundingBoxLeft: left,
    actualBoundingBoxRight: right,
  } = measuring.measureText(word);
  const origin = {
    x: PADDING + Math.ceil(left * scale),
    y: PADDING + Math.ceil(ascent * scale),
  };
  const width = origin.x + Math.ceil(right * scale) + PADDING;
  const height = origin.y + Math.ceil(descent * scale) + PADDING;
  if (width <= 2 * PADDING || height <= 2 * PADDING) {
    // Nothing is drawn for some characters
    return [];
  }

  const context = createScratchCanvas(target, Size({ width, height })).getContext("2d", {
    willReadFrequently: true,
  });
  if (context === null) {
    return null;
  }
  setStyle(context);
  context.fillStyle = "#000000";
  context.setTransform(scale, 0, 0, scale, origin.x, origin.y);
  context.fillText(word, 0, 0);
  const image = context.getImageData(0, 0, width, height);
  return isReadable(image) ? toContours(traceContours(image), origin, scale) : null;
}

/** Whether a picture is only black shapes, with nothing at its edges, as it was drawn. */
function isReadable({ data, height, width }: ImageData): boolean {
  const getAlpha = (x: number, y: number) => data[(y * width + x) * 4 + 3]!;
  for (let x = 0; x < width; x++) {
    if (getAlpha(x, 0) > 32 || getAlpha(x, height - 1) > 32) {
      return false;
    }
  }
  for (let y = 0; y < height; y++) {
    if (getAlpha(0, y) > 32 || getAlpha(width - 1, y) > 32) {
      return false;
    }
  }
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! > 128 && Math.max(data[i]!, data[i + 1]!, data[i + 2]!) > 48) {
      return false;
    }
  }
  return true;
}

/** Turns traced points into outlines at the text's own size, going from left to right. */
function toContours(
  loops: readonly (readonly Position[])[],
  origin: Position,
  scale: number,
): Contour[] {
  return loops
    .map((loop) => ({ loop, left: Math.min(...loop.map(({ x }) => x)) }))
    .sort((a, b) => a.left - b.left)
    .map(({ loop }) => {
      const points = loop.map(({ x, y }) => ({
        x: (x - origin.x) / scale,
        y: (y - origin.y) / scale,
      }));
      return {
        curves: points.map((point, index) => getLine(point, points[(index + 1) % points.length]!)),
        isClosed: true,
      };
    });
}
