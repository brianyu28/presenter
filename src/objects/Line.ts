import { LiveProps } from "../live/values/LiveValue";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";

export interface Line extends SlideObject {
  readonly objectType: typeof ObjectType.LINE;
  readonly color: Color;

  /** Pixels between dashes. If `null`, it's the same as `dashLength`. */
  readonly dashGap: number | null;

  /** Length of each dash in pixels, including its ends if they're rounded. 0 is a solid line. */
  readonly dashLength: number;

  readonly drawn: number;
  readonly endX: number;
  readonly endY: number;
  readonly isDrawnFromCenter: boolean;
  readonly isRounded: boolean;
  readonly startX: number;
  readonly startY: number;
  readonly width: number;
}

export function Line(props: LiveProps<Line> | null = null): Line {
  return SlideObject({
    objectType: ObjectType.LINE,
    color: DEFAULT_COLOR,
    dashGap: null,
    dashLength: 0,
    drawn: 1,
    endX: 100,
    endY: 100,
    isDrawnFromCenter: false,
    isRounded: false,
    startX: 0,
    startY: 0,
    width: 10,
    ...(props as Partial<Line> | null),
  });
}
