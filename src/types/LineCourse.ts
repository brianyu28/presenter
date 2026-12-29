import type { Anchor } from "./Anchor";
import { DEFAULT_LINE_ROUTE, LineRoute } from "./LineRoute";
import type { Position } from "./Position";
import type { SlideObject } from "./SlideObject";

/** Where a line or arrow goes. */
export interface LineCourse {
  /** An object that the line starts at, and follows as it moves and changes size. */
  readonly from: SlideObject | null;

  /** An object that the line ends at, and follows as it moves and changes size. */
  readonly to: SlideObject | null;

  /** The point of `from` that the line starts at. If `null`, it's the side that faces the end. */
  readonly fromAnchor: Anchor | null;

  /** The point of `to` that the line ends at. If `null`, it's the side that faces the start. */
  readonly toAnchor: Anchor | null;

  /** Pixels between the line and each object that it's attached to. */
  readonly gap: number;

  /** Where the line starts, or how far from where it attaches to `from`, if it has one. */
  readonly startX: number;
  readonly startY: number;

  /** Where the line ends, or how far from where it attaches to `to`, if it has one. */
  readonly endX: number;
  readonly endY: number;

  /** How the line gets to its end: `"straight"`, `"elbow"` or `"curved"`. */
  readonly route: LineRoute;

  /** Places that the line goes through on its way, in order. */
  readonly points: readonly Position[];

  /** How round the corners are, in pixels, for lines that aren't curved. */
  readonly cornerRadius: number;

  /**
   * The direction that a curved or elbow line sets off in, in degrees clockwise from the right, so
   * 90 is down. Elbow lines use the nearest of right, down, left and up. If `null`, it goes straight
   * out from the side that it's attached to.
   */
  readonly startAngle: number | null;

  /**
   * The direction that a curved or elbow line is going in when it gets to its end, in degrees
   * clockwise from the right, like `startAngle`. If `null`, it goes straight into the side that it's attached to.
   */
  readonly endAngle: number | null;
}

export function getDefaultLineCourse(props: { readonly to?: unknown } | null): LineCourse {
  // An attached end is where it attaches, unless it's moved from there
  const end = props?.to == null ? 100 : 0;
  return {
    from: null,
    to: null,
    fromAnchor: null,
    toAnchor: null,
    gap: 0,
    startX: 0,
    startY: 0,
    endX: end,
    endY: end,
    route: DEFAULT_LINE_ROUTE,
    points: [],
    cornerRadius: 0,
    startAngle: null,
    endAngle: null,
  };
}
