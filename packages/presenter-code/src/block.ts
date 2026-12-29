import {
  Anchor,
  type Color,
  type ComputedObject,
  type ComputedObjectContext,
  defineObject,
  Group,
  type Interpolator,
  Mask,
  Rectangle,
  type SlideObject,
  Text,
} from "presenter";

import { bodyTopOf, drawFrame, type WindowOptions } from "./chrome";
import { DEFAULT_CODE_THEME, DEFAULT_FONT_FAMILY } from "./defaults";
import { charsToContent, lineText } from "./document";
import {
  drawHighlights,
  type FocusChange,
  type FocusState,
  lineOpacities,
  NO_FOCUS,
  type TextMetrics,
} from "./focus";
import { type Caret, pieceAt, restingText, type TextFrame } from "./timeline";

/** Columns between the line numbers and the code. */
const LINE_NUMBER_GAP_COLS = 2;

/** A thin bar between characters, as in an editor, or a box behind one, as in a terminal. */
export type CaretStyle = "bar" | "block";

/**
 * How a block is drawn. Sizes that are `null` scale with the font size. Any of these can be
 * animated like other objects' properties, but animate `text`, `focus`, and `caret`, and the size
 * and scroll, with the methods of `Code` and `Terminal`, which keep track of them.
 */
export interface BlockProps {
  /** The text, as it is or partway through an edit. */
  readonly text: TextFrame;
  readonly focus: FocusState;
  readonly caret: Caret;
  /** Visible lines and columns. */
  readonly lines: number;
  readonly cols: number;
  /** Lines scrolled past, above the top of the block. */
  readonly scrollTop: number;

  readonly fontFamily: string;
  readonly fontSize: number;
  /** From the top of one line to the top of the next, as a multiple of the font size. */
  readonly lineSpacing: number;
  readonly padding: number | null;
  readonly backgroundColor: Color;
  readonly cornerRadius: number | null;
  readonly isBackgroundVisible: boolean;
  /** A title bar with window buttons. */
  readonly window: WindowOptions | null;
  /** Line numbers, with room for this many digits. */
  readonly lineNumbers: { readonly first: number; readonly digits: number } | null;
  readonly lineNumberColor: Color;
  readonly caretStyle: CaretStyle;
  readonly caretColor: Color;
  readonly caretWidth: number | null;

  // As for a Presenter.js group
  readonly x: number;
  readonly y: number;
  readonly anchor: Anchor;
  readonly scale: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotation: number;
  /** Where it turns around, in its own coordinates. `null` is its center. */
  readonly rotateOriginX: number | null;
  readonly rotateOriginY: number | null;
  readonly skewX: number;
  readonly skewY: number;
  /** The point that stays in place when it's skewed. `null` is its center. */
  readonly skewOriginX: number | null;
  readonly skewOriginY: number | null;
  /**
   * About how big it was when it was made, for placing other objects. Its font can't be measured until
   * it's drawn, so this expects characters 0.6 times as wide as the font size, as most are.
   */
  readonly width: number;
  readonly height: number;
}

export type Block = ComputedObject<BlockProps>;

/** What a block is made with. Its `width` and `height` come from the rest. */
export type BlockSettings = Partial<Omit<BlockProps, "width" | "height">> & {
  readonly opacity?: number;
};

const DEFAULTS: BlockProps = {
  text: restingText([]),
  focus: NO_FOCUS,
  caret: { line: 0, col: 0, opacity: 0 },
  lines: 1,
  cols: 1,
  scrollTop: 0,
  fontFamily: DEFAULT_FONT_FAMILY,
  fontSize: 100,
  lineSpacing: 1.15,
  padding: null,
  backgroundColor: DEFAULT_CODE_THEME.editor.background,
  cornerRadius: null,
  isBackgroundVisible: true,
  window: null,
  lineNumbers: null,
  lineNumberColor: DEFAULT_CODE_THEME.editor.lineNumber,
  caretStyle: "bar",
  caretColor: DEFAULT_CODE_THEME.editor.caret,
  caretWidth: null,
  x: 0,
  y: 0,
  anchor: Anchor.TOP_LEFT,
  scale: 1,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  rotateOriginX: null,
  rotateOriginY: null,
  skewX: 0,
  skewY: 0,
  skewOriginX: null,
  skewOriginY: null,
  width: 0,
  height: 0,
};

/** A caret that's appearing fades in where it's going, and one that's showing glides there. */
const interpolateCaret: Interpolator<Caret> = {
  check: (_value, key): _value is Caret => key === "caret",
  interpolate: (from, to, p) => {
    const mix = (a: number, b: number) => a + (b - a) * p;
    const opacity = mix(from.opacity, to.opacity);
    if (from.opacity === 0) return { ...to, opacity };
    if (to.opacity === 0) return { ...from, opacity };
    return { line: mix(from.line, to.line), col: mix(from.col, to.col), opacity };
  },
};

/** What's different about how code and terminals are drawn. */
interface BlockStyle {
  /** Space around the text, as a fraction of the font size. */
  readonly padding: number;
  /** Whether text is cut off at whole lines, or loosely, so a moved word can hop over the first. */
  readonly clipsToLines: boolean;
}

type FontMetrics = Pick<TextMetrics, "charWidth" | "lineBox">;

/** How many characters to measure at once, so that the width of each is precise. */
const MEASURED_CHARS = 100;

/** Measures a block's font, once for each size until fonts load or change. */
const measureFont = (
  { fontFamily, fontSize }: BlockProps,
  ctx: ComputedObjectContext<BlockProps>,
): FontMetrics =>
  ctx.memo("font", [fontFamily, fontSize], () => {
    const text = Text("0".repeat(MEASURED_CHARS), { fontFamily, fontSize });
    const { width, height } = ctx.measureText(text);
    return { charWidth: width / MEASURED_CHARS, lineBox: height };
  });

/** About what most monospace fonts measure, for before there's anything to measure with. */
const estimateFont = ({ fontSize }: BlockProps): FontMetrics => ({
  charWidth: 0.6 * fontSize,
  lineBox: 1.2 * fontSize,
});

/** The sizes of a block's parts, in pixels. */
function layoutOf(block: BlockProps, style: BlockStyle, { charWidth, lineBox }: FontMetrics) {
  const { fontSize, lineNumbers } = block;
  const pitch = block.lineSpacing * fontSize;
  const gutter = lineNumbers === null ? 0 : (lineNumbers.digits + LINE_NUMBER_GAP_COLS) * charWidth;
  const metrics: TextMetrics = { fontSize, charWidth, pitch, lineBox, gutter };
  const padding = block.padding ?? style.padding * fontSize;
  return {
    metrics,
    padding,
    bodyTop: bodyTopOf(block),
    width: gutter + block.cols * charWidth + padding * 2,
    bodyHeight: Math.max(block.lines - 1, 0) * pitch + lineBox + padding * 2,
  };
}

function drawCaret(
  block: BlockProps,
  { charWidth, fontSize, gutter, pitch, lineBox }: TextMetrics,
) {
  const { caret, caretStyle } = block;
  if (caret.opacity <= 0) return [];
  // A bar sits just before a column, and a block covers it
  const isBar = caretStyle === "bar";
  const width = isBar ? (block.caretWidth ?? 0.08 * fontSize) : charWidth;
  return [
    Rectangle({
      x: gutter + caret.col * charWidth - (isBar ? width / 2 : 0),
      y: caret.line * pitch + 0.02 * fontSize,
      width,
      height: lineBox * 0.96,
      fillColor: block.caretColor,
      opacity: caret.opacity,
    }),
  ];
}

/**
 * Draws each line, and any text flying between them. Lines out of view are left out, but blank ones
 * aren't, so that they're there when the code is copied.
 */
function drawText(
  block: BlockProps,
  focus: FocusChange,
  { charWidth, gutter, pitch }: TextMetrics,
  isInView: (line: number) => boolean,
): Text[] {
  const { text: frame, fontFamily, fontSize } = block;
  const { move, rows } = frame;
  const textAt = (line: number, col: number, content: Text["text"], opacity = 1) =>
    Text(content, {
      fontFamily,
      fontSize,
      x: gutter + col * charWidth,
      y: line * pitch,
      opacity,
    });

  const opacityOf = lineOpacities(focus, rows, frame);
  const lines = rows.flatMap(({ row, line }, index) =>
    !isInView(line) || move?.sliding.has(row.id) === false
      ? []
      : [textAt(line, 0, charsToContent(row.chars, opacityOf(index)))],
  );
  if (move === null) return lines;

  // Text that's fading in is dimmed as it will be after the move
  const newOpacityOf = lineOpacities(focus, move.to, frame);
  const pieces = move.pieces.flatMap((piece) => {
    const { line, col, opacity } = pieceAt(piece, move.progress, move.isBetweenLines);
    if (opacity <= 0 || !isInView(line)) return [];
    const dims = (piece.fade === "in" ? newOpacityOf : opacityOf)(piece.source.line);
    const start = piece.source.col;
    const content = charsToContent(
      piece.chars,
      typeof dims === "number" ? dims : (i) => dims(start + i),
    );
    return [textAt(line, col, content, opacity)];
  });
  return [...lines, ...pieces];
}

/** Draws a block's background, then back to front: line numbers, focus, and text and caret. */
function drawBlock(
  block: ComputedObject<BlockProps>,
  ctx: ComputedObjectContext<BlockProps>,
  style: BlockStyle,
): SlideObject[] {
  const { fontFamily, fontSize, lineNumbers, scrollTop } = block;
  const { metrics, padding, bodyTop, width, bodyHeight } = layoutOf(
    block,
    style,
    measureFont(block, ctx),
  );
  const { pitch } = metrics;
  const focus = ctx.transition("focus") ?? { from: block.focus, to: block.focus, progress: 1 };

  const firstLine = Math.floor(scrollTop - padding / pitch) - 1;
  const lastLine = Math.ceil(scrollTop + (bodyHeight - padding) / pitch);
  const isInView = (line: number) => line >= firstLine && line <= lastLine;

  const content: SlideObject[] = [];
  if (lineNumbers !== null) {
    const { first, digits } = lineNumbers;
    const start = Math.max(0, firstLine);
    const count = Math.max(0, Math.min(block.text.rows.length - 1, lastLine) - start + 1);
    for (let line = start; line < start + count; line++) {
      content.push(
        Text(String(first + line).padStart(digits, " "), {
          fontFamily,
          fontSize,
          color: block.lineNumberColor,
          y: line * pitch,
        }),
      );
    }
  }
  content.push(...drawHighlights(focus, block.text, metrics));
  const text = drawText(block, focus, metrics, isInView);
  const caret = drawCaret(block, metrics);
  content.push(...(block.caretStyle === "block" ? [...caret, ...text] : [...text, ...caret]));

  const clipTop = style.clipsToLines ? padding + 0.06 * fontSize : 0;
  const clipBottom = style.clipsToLines ? Math.max(0, padding - 0.1 * fontSize) : 0;
  const body = Mask([Group(content, { x: padding, y: bodyTop + padding - scrollTop * pitch })], {
    y: bodyTop + clipTop,
    width,
    height: bodyHeight - clipTop - clipBottom,
  });
  const { x, y, anchor, scale, scaleX, scaleY, rotation, rotateOriginX, rotateOriginY } = block;
  const { skewX, skewY, skewOriginX, skewOriginY } = block;
  return [
    Group([...drawFrame(block, width, bodyHeight), body], {
      width,
      height: bodyTop + bodyHeight,
      ...{ x, y, anchor, scale, scaleX, scaleY, rotation, rotateOriginX, rotateOriginY },
      ...{ skewX, skewY, skewOriginX, skewOriginY },
    }),
  ];
}

/** Defines a kind of block, drawn from its text, focus, and caret as they are at a moment. */
function defineBlock(type: string, style: BlockStyle) {
  const make = defineObject<BlockProps>({
    type,
    defaults: DEFAULTS,
    draw: (block, ctx) => drawBlock(block, ctx, style),
    describe: ({ text, window }) =>
      [
        ...(window?.title != null ? [window.title] : []),
        ...text.rows.map(({ row }) => lineText(row)),
      ]
        .join("\n")
        .trim(),
    interpolators: [interpolateCaret],
  });
  return (props: BlockSettings): Block => {
    const block = { ...DEFAULTS, ...props };
    const { width, bodyTop, bodyHeight } = layoutOf(block, style, estimateFont(block));
    return make({ ...props, width, height: bodyTop + bodyHeight });
  };
}

export const CodeBlock = defineBlock("Code", { padding: 0.6, clipsToLines: false });
export const TerminalBlock = defineBlock("Terminal", { padding: 0.5, clipsToLines: true });
