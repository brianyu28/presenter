import { Anchor } from "../../types/Anchor";
import { BoundingBox } from "../../types/BoundingBox";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";

/** How far across and down a box each anchor is, from 0 at the top left to 1 at the bottom right. */
export const ANCHOR_FRACTIONS: Readonly<Record<Anchor, Position>> = {
  [Anchor.TOP_LEFT]: { x: 0, y: 0 },
  [Anchor.TOP]: { x: 0.5, y: 0 },
  [Anchor.TOP_RIGHT]: { x: 1, y: 0 },
  [Anchor.LEFT]: { x: 0, y: 0.5 },
  [Anchor.CENTER]: { x: 0.5, y: 0.5 },
  [Anchor.RIGHT]: { x: 1, y: 0.5 },
  [Anchor.BOTTOM_LEFT]: { x: 0, y: 1 },
  [Anchor.BOTTOM]: { x: 0.5, y: 1 },
  [Anchor.BOTTOM_RIGHT]: { x: 1, y: 1 },
};

/** Returns where one of a box's anchors is. */
export function getAnchorPoint({ origin, size }: BoundingBox, anchor: Anchor): Position {
  const { x, y } = ANCHOR_FRACTIONS[anchor];
  return Position({ x: origin.x + size.width * x, y: origin.y + size.height * y });
}

export function getBoundingBox({ x, y }: Position, anchor: Anchor, size: Size): BoundingBox {
  const fraction = ANCHOR_FRACTIONS[anchor];
  return BoundingBox({
    origin: Position({ x: x - size.width * fraction.x, y: y - size.height * fraction.y }),
    size,
  });
}
