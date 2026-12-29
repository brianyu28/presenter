import { Text } from "../objects/Text";
import { UnifiedCanvasContext } from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import { Color } from "../types/Color";
import { TextStyle } from "../types/TextStyle";
import { getRgbStringForColor } from "../utils/color/getRgbStringForColor";
import type { DrawnLine } from "./getDrawnLines";
import { getLetterSpacingInPixels } from "./getLetterSpacingInPixels";
import type { TextBox } from "./getTextBox";
import { getTextScriptVariant } from "./getTextScriptVariant";
import { setContextWithTextStyle } from "./setContextWithTextStyle";

/** A line under or through some text. */
export interface TextDecoration {
  readonly color: Color;
  readonly left: number;
  readonly right: number;
  readonly thickness: number;
  readonly top: number;
}

// In proportion to the font size, measured from the baseline to the middle of the line
const THICKNESS = 0.06;
const UNDERLINE_DEPTH = 0.13;
const STRIKETHROUGH_HEIGHT = 0.27;

/** Whether any part of some text is underlined or struck through. */
export function hasTextDecorations(text: Text, { block }: TextBox): boolean {
  const isDecorated = ({ strikethrough, underline }: Partial<TextStyle>) =>
    strikethrough === true || underline === true;
  return isDecorated(text) || block.lines.some(({ units }) => units.some(isDecorated));
}

/** Returns the lines under and through a line of text, as much of it as is shown. */
export function getTextDecorations(
  { baselineY, units }: DrawnLine,
  style: TextStyle,
  ctx: UnifiedCanvasContext,
): TextDecoration[] {
  const getRuns = (
    name: "strikethrough" | "underline",
    getCenter: (unitStyle: TextStyle) => { readonly y: number; readonly fontSize: number },
  ) => {
    const runs: TextDecoration[] = [];
    let isContinuing = false;
    for (const { unit, x } of units) {
      const { text, ...unitStyle } = unit;
      if (text === "") {
        continue;
      }
      const combinedStyle = { ...style, ...unitStyle };
      if (!combinedStyle[name]) {
        isContinuing = false;
        continue;
      }
      setContextWithTextStyle(ctx, combinedStyle);
      const { fontSize, y } = getCenter(combinedStyle);
      const thickness = fontSize * THICKNESS;
      const run: TextDecoration = {
        color: combinedStyle.color,
        left: x,
        // The space after the last letter isn't part of the text
        right: x + ctx.context.measureText(text).width - getLetterSpacingInPixels(combinedStyle),
        thickness,
        top: baselineY + y - thickness / 2,
      };
      const previous = isContinuing ? runs.pop() : undefined;
      if (previous === undefined) {
        runs.push(run);
      } else if (isSameLine(previous, run)) {
        // One line has no seams, unlike two that meet
        runs.push({ ...previous, right: run.right });
      } else {
        runs.push({ ...previous, right: x }, run);
      }
      isContinuing = true;
    }
    return runs;
  };

  return [
    // Subscripts and superscripts share the line under the text around them
    ...getRuns("underline", ({ fontSize }) => ({ y: fontSize * UNDERLINE_DEPTH, fontSize })),
    ...getRuns("strikethrough", (unitStyle) => {
      const { baselineShift, fontSize } = getTextScriptVariant(unitStyle);
      return { y: baselineShift - fontSize * STRIKETHROUGH_HEIGHT, fontSize };
    }),
  ];
}

function isSameLine(a: TextDecoration, b: TextDecoration): boolean {
  return (
    a.top === b.top &&
    a.thickness === b.thickness &&
    getRgbStringForColor(a.color) === getRgbStringForColor(b.color)
  );
}
