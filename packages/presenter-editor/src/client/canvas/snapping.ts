import { Bounds } from "./hitTesting";

/** A line that something being dragged lines up with, in the canvas's coordinates. */
export interface Guide {
  readonly axis: "x" | "y";
  /** Where the line is along its axis */
  readonly position: number;
  /** Where it starts and ends along the other axis */
  readonly start: number;
  readonly end: number;
}

interface Target {
  readonly position: number;
  readonly start: number;
  readonly end: number;
}

/** Places that something could line up with: the slide's edges and center, and other objects. */
export function getSnapTargets(
  others: Bounds[],
  slide: { width: number; height: number },
): Record<"x" | "y", Target[]> {
  const x: Target[] = [0, slide.width / 2, slide.width].map((position) => ({
    position,
    start: 0,
    end: slide.height,
  }));
  const y: Target[] = [0, slide.height / 2, slide.height].map((position) => ({
    position,
    start: 0,
    end: slide.width,
  }));
  for (const bounds of others) {
    for (const position of getEdges(bounds, "x")) {
      x.push({ position, start: bounds.y, end: bounds.y + bounds.height });
    }
    for (const position of getEdges(bounds, "y")) {
      y.push({ position, start: bounds.x, end: bounds.x + bounds.width });
    }
  }
  return { x, y };
}

/**
 * Returns how much further to move something so that one of its edges or its center lines up
 * with a target, if one is close enough, along with lines to show where it lines up.
 */
export function snap(
  bounds: Bounds,
  targets: Record<"x" | "y", Target[]>,
  threshold: number,
): { x: number; y: number; guides: Guide[] } {
  const result = { x: 0, y: 0, guides: [] as Guide[] };
  for (const axis of ["x", "y"] as const) {
    let best: number | null = null;
    for (const edge of getEdges(bounds, axis)) {
      for (const { position } of targets[axis]) {
        const distance = position - edge;
        if (
          Math.abs(distance) <= threshold &&
          (best === null || Math.abs(distance) < Math.abs(best))
        ) {
          best = distance;
        }
      }
    }
    if (best === null) {
      continue;
    }
    result[axis] = best;
    const moved = { ...bounds, [axis]: bounds[axis] + best };
    const [start, end] =
      axis === "x" ? [moved.y, moved.y + moved.height] : [moved.x, moved.x + moved.width];
    for (const edge of getEdges(moved, axis)) {
      const matches = targets[axis].filter(({ position }) => Math.abs(position - edge) < 0.5);
      if (matches.length > 0) {
        result.guides.push({
          axis,
          position: edge,
          start: Math.min(start, ...matches.map((match) => match.start)),
          end: Math.max(end, ...matches.map((match) => match.end)),
        });
      }
    }
  }
  return result;
}

function getEdges(bounds: Bounds, axis: "x" | "y"): number[] {
  const [start, size] = axis === "x" ? [bounds.x, bounds.width] : [bounds.y, bounds.height];
  return [start, start + size / 2, start + size];
}

/** The space between something and what's next to it, which is shown while it's dragged. */
export interface Gap {
  /** Which way the space goes across */
  readonly axis: "x" | "y";
  readonly start: number;
  readonly end: number;
  /** Where the line that measures it is along the other axis */
  readonly position: number;
}

/**
 * Returns the space between something and the closest thing on each of its sides, out of the
 * ones that are across from it.
 */
export function getGaps(bounds: Bounds, others: Bounds[]): Gap[] {
  const gaps: Gap[] = [];
  for (const axis of ["x", "y"] as const) {
    const [start, size] = axis === "x" ? [bounds.x, bounds.width] : [bounds.y, bounds.height];
    const [acrossStart, acrossSize] =
      axis === "x" ? [bounds.y, bounds.height] : [bounds.x, bounds.width];
    let before: Gap | null = null;
    let after: Gap | null = null;
    for (const other of others) {
      const [otherStart, otherSize] =
        axis === "x" ? [other.x, other.width] : [other.y, other.height];
      const [otherAcrossStart, otherAcrossSize] =
        axis === "x" ? [other.y, other.height] : [other.x, other.width];
      const overlapStart = Math.max(acrossStart, otherAcrossStart);
      const overlapEnd = Math.min(acrossStart + acrossSize, otherAcrossStart + otherAcrossSize);
      if (overlapEnd <= overlapStart) {
        continue;
      }
      const position = (overlapStart + overlapEnd) / 2;
      const otherEnd = otherStart + otherSize;
      if (otherEnd <= start && (before === null || otherEnd > before.start)) {
        before = { axis, start: otherEnd, end: start, position };
      } else if (otherStart >= start + size && (after === null || otherStart < after.end)) {
        after = { axis, start: start + size, end: otherStart, position };
      }
    }
    for (const gap of [before, after]) {
      if (gap !== null && gap.end - gap.start >= 1) {
        gaps.push(gap);
      }
    }
  }
  return gaps;
}
