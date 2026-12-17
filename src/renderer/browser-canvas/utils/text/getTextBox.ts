import { Text } from "../../../../objects/Text";
import { BoundingBox } from "../../../../types/BoundingBox";
import { Position } from "../../../../types/Position";
import { Size } from "../../../../types/Size";
import { getBoundingBox } from "../../../../utils/layout/getBoundingBox";
import {
  getTextBoxStyle,
  getVerticalAlignmentFraction,
  TextBoxStyle,
} from "../../../../utils/objects/text/getTextBoxStyle";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { getTextBlock, TextBlock } from "./getTextBlock";

export interface TextBox {
  /** The text, laid out inside the box's padding */
  readonly block: TextBlock;
  /** Where the box is on the slide */
  readonly bounds: BoundingBox;
  /** Where the text block's top left corner is on the slide */
  readonly textOrigin: Position;
  readonly style: TextBoxStyle;
}

/** Lays out text in its box, and determines where the box goes. */
export function getTextBox(text: Text, ctx: UnifiedCanvasContext): TextBox {
  const style = getTextBoxStyle(text);
  const { height, paddingX, paddingY, verticalAlignment } = style;
  const block = getTextBlock(text, ctx);

  // Objects from libraries created before `width` was introduced might omit it
  const width = text.width ?? null;
  const size = Size({
    width: width ?? block.size.width + paddingX * 2,
    height: height ?? block.size.height + paddingY * 2,
  });
  const bounds = getBoundingBox(Position({ x: text.x, y: text.y }), text.anchor, size);

  // Text that's taller than its box spills out of it, past the side that it's aligned with
  const extraHeight = size.height - paddingY * 2 - block.size.height;
  const textOrigin = Position({
    x: bounds.origin.x + paddingX,
    y: bounds.origin.y + paddingY + extraHeight * getVerticalAlignmentFraction(verticalAlignment),
  });

  return { block, bounds, style, textOrigin };
}
