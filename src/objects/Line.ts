import { LiveProps } from "../live/values/LiveValue";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { getDefaultLineEnds, LineEnds } from "../types/LineEnds";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { defined } from "../utils/core/defined";

export interface Line extends SlideObject, LineEnds {
  readonly objectType: typeof ObjectType.LINE;
  readonly color: Color;

  /** Pixels between dashes. If `null`, it's the same as `dashLength`. */
  readonly dashGap: number | null;

  /** Length of each dash in pixels, including its ends if they're rounded. 0 is a solid line. */
  readonly dashLength: number;

  readonly drawn: number;
  readonly isDrawnFromCenter: boolean;
  readonly isRounded: boolean;
  readonly width: number;
}

/**
 * A line between two points, or between two objects, like `Line({ from: box, to: circle })`, which
 * it stays connected to.
 */
export function Line(props: LiveProps<Line> | null = null): Line {
  return SlideObject({
    objectType: ObjectType.LINE,
    color: DEFAULT_COLOR,
    dashGap: null,
    dashLength: 0,
    drawn: 1,
    isDrawnFromCenter: false,
    isRounded: false,
    width: 10,
    ...getDefaultLineEnds(props),
    ...defined(props as Partial<Line> | null),
  });
}
