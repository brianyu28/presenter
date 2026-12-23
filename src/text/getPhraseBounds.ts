import type { Text } from "../objects/Text";
import { UnifiedCanvasContext } from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import { BoundingBox } from "../types/BoundingBox";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { findText, TextTarget } from "./findText";
import { getLetterSpacingInPixels } from "./getLetterSpacingInPixels";
import { getLineX } from "./getLineX";
import { getTextBox } from "./getTextBox";
import { getTextStyleFromText } from "./getTextStyleFromText";
import { setContextWithTextStyle } from "./setContextWithTextStyle";

/**
 * Returns the box around a phrase in text, or around all of the text if `target` is `null`, with a
 * box for each line that it's on. A new line in the text counts as a space.
 */
export function getPhraseBounds(
  text: Text,
  target: TextTarget | null,
  ctx: UnifiedCanvasContext,
): BoundingBox[] {
  const { block, textOrigin } = getTextBox(text, ctx);
  const style = getTextStyleFromText(text);

  let content = "";
  const lines = block.lines.map((line, index) => {
    const start = content.length;
    content += line.units.map((unit) => unit.text).join("") + " ".repeat(line.trailingSpaces);
    if (block.lines[index + 1]?.lineIndex !== line.lineIndex) {
      content += " ";
    }
    return { line, start };
  });
  const range = target === null ? { start: 0, end: content.length } : findText(content, target);

  return lines.flatMap(({ line, start: lineStart }) => {
    let start = lineStart;
    let x = textOrigin.x + getLineX(text.alignment, block, line);
    const parts = line.units.flatMap((unit, index) => {
      const { bottom, top, width } = line.measurements[index]!;
      const [from, to] = [range.start, range.end].map((offset) =>
        Math.min(Math.max(offset - start, 0), unit.text.length),
      ) as [number, number];
      const { text: unitText, ...unitStyle } = unit;
      const combinedStyle = { ...style, ...unitStyle };
      setContextWithTextStyle(ctx, combinedStyle);
      const measure = (length: number) => ctx.context.measureText(unitText.slice(0, length)).width;
      const part = {
        left: x + measure(from),
        // The space after the last letter isn't part of the phrase
        right: x + measure(to) - getLetterSpacingInPixels(combinedStyle),
        bottom,
        top,
      };
      start += unitText.length;
      x += width;
      return to > from ? [part] : [];
    });
    const first = parts[0];
    const last = parts.at(-1);
    if (first === undefined || last === undefined) {
      return [];
    }
    const top = Math.max(...parts.map((part) => part.top));
    const bottom = Math.max(...parts.map((part) => part.bottom));
    return BoundingBox({
      origin: Position({ x: first.left, y: textOrigin.y + line.baseline - top }),
      size: Size({ width: last.right - first.left, height: top + bottom }),
    });
  });
}
