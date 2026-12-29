/** How a line or arrow gets from its start to its end. */
export const LineRoute = {
  /** Goes straight there, or straight from each of its `points` to the next. */
  STRAIGHT: "straight",
  /** Only goes across and up or down, turning at right angles. */
  ELBOW: "elbow",
  /** Bends smoothly. */
  CURVED: "curved",
} as const;

export type LineRoute = (typeof LineRoute)[keyof typeof LineRoute];

export const DEFAULT_LINE_ROUTE: LineRoute = LineRoute.STRAIGHT;
