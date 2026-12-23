import { Alignment } from "../types/Alignment";
import { assertNever } from "../utils/core/assertNever";
import { TextBlock, TextBlockLine } from "./getTextBlock";

/** Returns where the text of a line starts, from the left side of the text block that it's in. */
export function getLineX(
  alignment: Alignment,
  { size }: TextBlock,
  { indent, width }: TextBlockLine,
): number {
  return indent + getAlignmentOffset(alignment, size.width - indent - width);
}

/** Returns how far to move a line to the right, given the space left over beside it. */
function getAlignmentOffset(alignment: Alignment, extraWidth: number): number {
  switch (alignment) {
    case Alignment.LEFT:
      return 0;
    case Alignment.CENTER:
      return extraWidth / 2;
    case Alignment.RIGHT:
      return extraWidth;
    default:
      return assertNever(alignment);
  }
}
