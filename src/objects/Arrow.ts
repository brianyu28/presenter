import { isLiveValue, LiveProps } from "../live/values/LiveValue";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { getDefaultLineCourse, LineCourse } from "../types/LineCourse";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { defined } from "../utils/core/defined";

export interface Arrow extends SlideObject, LineCourse {
  readonly objectType: typeof ObjectType.ARROW;
  readonly arrowheadSize: number;
  readonly color: Color;

  /** Pixels between dashes, which only the arrow's shaft has. If `null`, it's the same as `dashLength`. */
  readonly dashGap: number | null;

  /** Length of each dash in pixels. 0 is a solid line. */
  readonly dashLength: number;

  readonly drawn: number;
  readonly isArrowheadDoubled: boolean;
  readonly isArrowheadFilled: boolean;
  readonly isDrawnFromCenter: boolean;
  readonly width: number;
}

/**
 * An arrow from one point to another, or from one object to another, like
 * `Arrow({ from: box, to: circle, gap: 20 })`, which it stays connected to. It's straight, unless its
 * `route` is `"elbow"` or `"curved"`.
 */
export function Arrow(props: LiveProps<Arrow> | null = null): Arrow {
  const { arrowheadSize: inputArrowheadSize, width = 10, ...rest } = props || {};
  const arrowheadSize =
    inputArrowheadSize ?? (isLiveValue(width) ? width.map((value) => value * 4) : width * 4);

  return SlideObject({
    objectType: ObjectType.ARROW,
    arrowheadSize,
    color: DEFAULT_COLOR,
    dashGap: null,
    dashLength: 0,
    drawn: 1,
    isArrowheadDoubled: false,
    isArrowheadFilled: false,
    isDrawnFromCenter: false,
    width,
    ...getDefaultLineCourse(rest),
    ...defined(rest as Partial<Arrow>),
  }) as Arrow;
}
