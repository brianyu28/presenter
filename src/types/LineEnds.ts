import type { Anchor } from "./Anchor";
import type { SlideObject } from "./SlideObject";

/** Where a line or arrow starts and ends. */
export interface LineEnds {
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
}

export function getDefaultLineEnds(props: { readonly to?: unknown } | null): LineEnds {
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
  };
}
