import type pptxgen from "pptxgenjs";

type DashType = NonNullable<pptxgen.ShapeLineProps["dashType"]>;

/** PowerPoint's kinds of dashes, with their lengths and gaps as multiples of the line's width. */
const DASH_TYPES: readonly (readonly [type: DashType, dash: number, gap: number])[] = [
  ["sysDot", 1, 1],
  ["sysDash", 3, 1],
  ["dash", 4, 3],
  ["lgDash", 8, 3],
];

export interface DashStyle {
  readonly dashGap: number | null;
  readonly dashLength: number;
}

/**
 * Returns the PowerPoint dashes that look most like a line's, or `null` if it's solid. PowerPoint only
 * has a few kinds, whose sizes depend on the line's width.
 */
export function getPptxDashType(
  { dashGap, dashLength }: DashStyle,
  lineWidth: number,
): DashType | null {
  const gapLength = dashGap ?? dashLength;
  // Objects from libraries created before dashes were introduced might omit them
  if (!(dashLength > 0 && gapLength > 0 && lineWidth > 0)) {
    return null;
  }
  const getDifference = ([, dash, gap]: (typeof DASH_TYPES)[number]) =>
    Math.abs(Math.log(dashLength / lineWidth / dash)) +
    Math.abs(Math.log(gapLength / lineWidth / gap));
  const [type] = DASH_TYPES.reduce((best, next) =>
    getDifference(next) < getDifference(best) ? next : best,
  );
  return type;
}
