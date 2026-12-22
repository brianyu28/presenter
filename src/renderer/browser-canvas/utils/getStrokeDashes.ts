interface Args {
  /** How much longer a dash is than it's asked to be, because of its rounded ends. */
  readonly capLength: number;
  readonly dashGap: number | null;
  readonly dashLength: number;
  readonly drawn: number;
  readonly isDrawnFromCenter: boolean;
  /** Whether the part that's drawn always ends in a dash. */
  readonly isEndDashed: boolean;
  readonly pathLength: number;
}

interface StrokeDashes {
  /** Lengths of dashes and the gaps after them, for `setLineDash`. Empty for a solid stroke. */
  readonly pattern: number[];
  /** For `lineDashOffset` */
  readonly offset: number;
}

/**
 * Returns the dashes that draw part of a path. A canvas has no other way to draw part of a path, so a
 * solid stroke is drawn as one long dash. A dashed one has all of its dashes listed, so that they stay
 * where they are while more of the path is drawn. Returns `null` if only a gap is drawn.
 */
export function getStrokeDashes({
  capLength,
  dashGap,
  dashLength,
  drawn,
  isDrawnFromCenter,
  isEndDashed,
  pathLength,
}: Args): StrokeDashes | null {
  // Objects from libraries created before dashes were introduced might omit them
  const dash = dashLength ?? 0;
  const gap = dashGap ?? dash;
  // Dashes too small to see are drawn as a solid stroke
  const isDashed = dash > 0 && gap > 0 && dash + gap >= 1;
  const body = Math.max(0, dash - capLength);
  const pitch = dash + gap;

  if (drawn === 1 && !(isDashed && isEndDashed)) {
    return { offset: 0, pattern: isDashed ? [body, pitch - body] : [] };
  }

  const drawnLength = pathLength * drawn;
  if (!isDashed) {
    const fullLength = pathLength + capLength;
    return {
      offset: isDrawnFromCenter ? -(fullLength - drawnLength) / 2 : 0,
      // Use a gap as long as the path so that the dash never repeats, even if the length is imprecise
      pattern: [drawnLength, fullLength],
    };
  }

  const start = isDrawnFromCenter ? (pathLength - drawnLength) / 2 : 0;
  const end = start + drawnLength;
  const dashes: { from: number; to: number }[] = [];
  for (let from = Math.floor(start / pitch) * pitch; from <= end; from += pitch) {
    if (from + body >= start) {
      dashes.push({ from: Math.max(start, from), to: Math.min(end, from + body) });
    }
  }
  if (isEndDashed) {
    const last = { from: Math.max(start, end - body), to: end };
    // Dashes that are too close to the last one become part of it
    while (dashes.length > 0 && last.from - dashes.at(-1)!.to < gap / 2) {
      last.from = Math.min(last.from, dashes.pop()!.from);
    }
    dashes.push(last);
  }

  const first = dashes[0];
  if (first === undefined) {
    return null;
  }
  return {
    offset: -first.from,
    pattern: dashes.flatMap(({ from, to }, i) => [
      to - from,
      (dashes[i + 1]?.from ?? to + pathLength + pitch) - to,
    ]),
  };
}
