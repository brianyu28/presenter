import { Anchor } from "../../types/Anchor";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";

/** Properties that put an object's center somewhere. */
export interface CenteredPosition extends Position {
  readonly anchor: typeof Anchor.CENTER;
}

interface Return {
  /** Puts an object in the middle of the slide, like `Text("Hello", { ...centered })`. */
  centered: CenteredPosition;
  /** Puts an object's center at a position, given as proportions of the slide's size. */
  centeredAt: (xProportion: number, yProportion: number) => CenteredPosition;
  scaleX: (proportion: number) => number;
  scaleY: (proportion: number) => number;
  position: (xProportion: number, yProportion: number) => Position;
}

/** Returns sizing functions for calculating proportional sizes. */
export function getSizingFunctions(size: Size): Return {
  const scaleX = (proportion: number) => size.width * proportion;
  const scaleY = (proportion: number) => size.height * proportion;
  const position = (xProportion: number, yProportion: number) =>
    Position({ x: scaleX(xProportion), y: scaleY(yProportion) });
  const centeredAt = (xProportion: number, yProportion: number): CenteredPosition => ({
    ...position(xProportion, yProportion),
    anchor: Anchor.CENTER,
  });

  return { centered: centeredAt(0.5, 0.5), centeredAt, scaleX, scaleY, position };
}
