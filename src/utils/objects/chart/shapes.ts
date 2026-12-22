import { toPathNumber as n } from "./ChartStyle";

interface Point {
  readonly x: number;
  readonly y: number;
}

export function getLinePath(points: readonly Point[]): string {
  return points.map(({ x, y }, i) => `${i === 0 ? "M" : "L"} ${n(x)} ${n(y)}`).join(" ");
}

/** Returns a dashed line, as one path. */
export function getDashedPath(from: Point, to: Point, dash: number, gap: number): string {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length < 1 || dash + gap <= 0) {
    return getLinePath([from, to]);
  }
  const at = (distance: number): Point => ({
    x: from.x + ((to.x - from.x) * distance) / length,
    y: from.y + ((to.y - from.y) * distance) / length,
  });
  const dashes: string[] = [];
  for (let start = 0; start < length; start += dash + gap) {
    dashes.push(getLinePath([at(start), at(Math.min(length, start + dash))]));
  }
  return dashes.join(" ");
}

/** How round each corner of a box is. */
export interface CornerRadii {
  readonly topLeft?: number;
  readonly topRight?: number;
  readonly bottomRight?: number;
  readonly bottomLeft?: number;
}

/** Returns a box whose corners can be round or square. */
export function getBoxPath(
  left: number,
  top: number,
  right: number,
  bottom: number,
  { topLeft = 0, topRight = 0, bottomRight = 0, bottomLeft = 0 }: CornerRadii,
): string {
  const [width, height] = [right - left, bottom - top];
  // Corners that would overlap are made smaller, together
  const fit = (size: number, a: number, b: number) => (a + b > size ? size / (a + b) : 1);
  const scale = Math.max(
    0,
    Math.min(
      fit(width, topLeft, topRight),
      fit(width, bottomLeft, bottomRight),
      fit(height, topLeft, bottomLeft),
      fit(height, topRight, bottomRight),
    ),
  );
  const [tl, tr, br, bl] = [topLeft, topRight, bottomRight, bottomLeft].map((r) => r * scale) as [
    number,
    number,
    number,
    number,
  ];
  const corner = (radius: number, x: number, y: number) =>
    radius > 0 ? ` A ${n(radius)} ${n(radius)} 0 0 1 ${n(x)} ${n(y)}` : "";
  return (
    `M ${n(left + tl)} ${n(top)} L ${n(right - tr)} ${n(top)}` +
    corner(tr, right, top + tr) +
    ` L ${n(right)} ${n(bottom - br)}` +
    corner(br, right - br, bottom) +
    ` L ${n(left + bl)} ${n(bottom)}` +
    corner(bl, left, bottom - bl) +
    ` L ${n(left)} ${n(top + tl)}` +
    corner(tl, left + tl, top) +
    " Z"
  );
}

function getPointAround(centerX: number, centerY: number, radius: number, angle: number): Point {
  return { x: centerX + radius * Math.sin(angle), y: centerY - radius * Math.cos(angle) };
}

/**
 * Returns a slice of a pie from `start` to `end`, clockwise from the top, between radii `inner` (0
 * for a pie) and `outer`. The slice is half of `gap` narrower on each side, so that slices have
 * even gaps between them. Returns `null` for slices too thin to show.
 */
export function getSlicePath(
  centerX: number,
  centerY: number,
  inner: number,
  outer: number,
  start: number,
  end: number,
  gap: number,
): string | null {
  if (outer <= 0) {
    return null;
  }
  const around = (radius: number, angle: number) => getPointAround(centerX, centerY, radius, angle);
  const arc = (radius: number, isLarge: boolean, isClockwise: boolean, to: Point) =>
    `A ${n(radius)} ${n(radius)} 0 ${isLarge ? 1 : 0} ${isClockwise ? 1 : 0} ${n(to.x)} ${n(to.y)}`;

  const half = gap / 2;
  const span = end - start;
  if (span >= Math.PI * 2 - 1e-6) {
    // A whole circle is two halves, since one arc can't end where it starts
    const ring = (radius: number, isClockwise: boolean) => {
      const [top, bottom] = [around(radius, 0), around(radius, Math.PI)];
      return `M ${n(top.x)} ${n(top.y)} ${arc(radius, true, isClockwise, bottom)} ${arc(radius, true, isClockwise, top)} Z`;
    };
    // Going around the hole the other way leaves it empty
    return inner > 0 ? `${ring(outer, true)} ${ring(inner, false)}` : ring(outer, true);
  }

  const outerInset = Math.asin(Math.min(1, half / outer));
  const outerSpan = span - 2 * outerInset;
  if (outerSpan <= 1e-4) {
    return null;
  }
  const from = around(outer, start + outerInset);
  const to = around(outer, end - outerInset);
  const edge = `M ${n(from.x)} ${n(from.y)} ${arc(outer, outerSpan > Math.PI, true, to)}`;

  // Where the slice's straight sides meet, after moving each side in by half the gap
  const apex = span < Math.PI ? half / Math.sin(span / 2) : 0;
  const innerInset = inner > 0 ? Math.asin(Math.min(1, half / inner)) : Math.PI;
  const innerSpan = span - 2 * innerInset;
  if (inner > apex && innerSpan > 1e-4) {
    const back = around(inner, end - innerInset);
    const last = around(inner, start + innerInset);
    return `${edge} L ${n(back.x)} ${n(back.y)} ${arc(inner, innerSpan > Math.PI, false, last)} Z`;
  }
  const point = around(Math.min(apex, outer * 0.9), (start + end) / 2);
  return `${edge} L ${n(point.x)} ${n(point.y)} Z`;
}

/**
 * Moves positions apart so that they're at least `spacing` from each other, keeping them in order,
 * as near to where they were as possible, and between `min` and `max` if there's room.
 */
export function spreadApart(
  positions: readonly number[],
  spacing: number,
  min: number,
  max: number,
): number[] {
  const order = positions.map((_, i) => i).sort((a, b) => positions[a]! - positions[b]!);
  const room = order.length > 1 ? (max - min) / (order.length - 1) : Infinity;
  const gap = Math.min(spacing, Math.max(0, room));

  // Positions that are too close become a group, spread evenly around where its middle was
  const groups: { sum: number; members: number[] }[] = [];
  const getStart = ({ sum, members }: { sum: number; members: number[] }) => {
    const length = (members.length - 1) * gap;
    return Math.min(Math.max(sum / members.length - length / 2, min), max - length);
  };
  for (const index of order) {
    let group = { sum: positions[index]!, members: [index] };
    for (
      let previous = groups.at(-1);
      previous !== undefined &&
      getStart(group) < getStart(previous) + previous.members.length * gap - 1e-6;
      previous = groups.at(-1)
    ) {
      groups.pop();
      group = {
        sum: previous.sum + group.sum,
        members: [...previous.members, ...group.members],
      };
    }
    groups.push(group);
  }
  const result = [...positions];
  for (const group of groups) {
    const start = getStart(group);
    group.members.forEach((index, i) => {
      result[index] = start + i * gap;
    });
  }
  return result;
}
