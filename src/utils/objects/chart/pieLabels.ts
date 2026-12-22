import { clampUnit, lerp } from "./math";

/** The space between a pie and its labels, for each pixel of their font size. */
export const LABEL_GAP = 0.3;

/** A pie slice's label: a box to place beside the slice, whose angles are in radians from the top. */
export interface SliceLabel {
  readonly start: number;
  readonly end: number;
  readonly width: number;
  readonly height: number;
  /** How far the label is from the middle of the pie, up to the nearest part of its box. */
  readonly distance: number;
  /** How much further out the label can go if it has to move away from its slice. */
  readonly spare: number;
  /** From 0 to 1, less for a label that's fading, which others don't move as far away from. */
  readonly presence: number;
}

/** Where the middle of a label goes, from the middle of the pie. */
export interface LabelPlace {
  readonly x: number;
  readonly y: number;
  /** The angle that the label is at, which may be past the ends of its slice. */
  readonly angle: number;
}

/** The most that two labels are moved apart at a time. */
const MOST_PUSH = Math.PI / 3;
const ROUNDS = 40;

/**
 * Lines up labels with the middles of their slices, just outside the pie. Those that would overlap
 * move apart around the pie, and labels of large slices move the most, since they have more room to
 * while staying beside their slices.
 */
export function placeSliceLabels(labels: readonly SliceLabel[], gap: number): LabelPlace[] {
  const angles = labels.map(({ start, end }) => (start + end) / 2);
  const isOverlapping = (a: number, b: number, angleA: number, angleB: number) => {
    const [labelA, labelB] = [labels[a]!, labels[b]!];
    const [placeA, placeB] = [placeLabel(labelA, angleA), placeLabel(labelB, angleB)];
    const size = labelA.presence * labelB.presence;
    return (
      Math.abs(placeA.x - placeB.x) < size * ((labelA.width + labelB.width) / 2 + 4 * gap) &&
      Math.abs(placeA.y - placeB.y) < size * ((labelA.height + labelB.height) / 2 + gap)
    );
  };

  for (let round = 0; round < ROUNDS; round++) {
    let isMoved = false;
    for (let a = 0; a < labels.length; a++) {
      // The last label is next to the first one, around the top of the pie
      const b = (a + 1) % labels.length;
      if (a === b || !isOverlapping(a, b, angles[a]!, angles[b]!)) {
        continue;
      }
      const [sizeA, sizeB] = [a, b].map((i) => labels[i]!.end - labels[i]!.start) as [
        number,
        number,
      ];
      const share = Math.min(0.85, Math.max(0.15, sizeA / (sizeA + sizeB || 1)));
      let [near, far] = [0, MOST_PUSH];
      for (let step = 0; step < 14; step++) {
        const push = (near + far) / 2;
        const isTooNear = isOverlapping(
          a,
          b,
          angles[a]! - push * share,
          angles[b]! + push * (1 - share),
        );
        [near, far] = isTooNear ? [push, far] : [near, push];
      }
      angles[a]! -= far * share;
      angles[b]! += far * (1 - share);
      isMoved = true;
    }
    if (!isMoved) {
      break;
    }
  }
  return labels.map((label, i) => placeLabel(label, angles[i]!));
}

/** Places a label's middle straight out from the middle of the pie, as near as it can be. */
function placeLabel(label: SliceLabel, angle: number): LabelPlace {
  const { width, height, spare } = label;
  // Those past the ends of their slices go further out, to leave room for their lines
  const past = getAngleOutside(label, { angle }) * label.distance;
  const distance = label.distance + Math.min(spare, past / 2);
  const [halfWidth, halfHeight] = [width / 2, height / 2];
  const [sin, cos] = [Math.abs(Math.sin(angle)), Math.abs(Math.cos(angle))];
  let out: number;
  if ((distance + halfHeight) * sin <= halfWidth * cos) {
    // The box's top or bottom is what's nearest the pie
    out = (distance + halfHeight) / cos;
  } else if ((distance + halfWidth) * cos <= halfHeight * sin) {
    out = (distance + halfWidth) / sin;
  } else {
    const along = halfWidth * sin + halfHeight * cos;
    out = along + Math.sqrt(along ** 2 - halfWidth ** 2 - halfHeight ** 2 + distance ** 2);
  }
  return { x: out * Math.sin(angle), y: -out * Math.cos(angle), angle };
}

/** Returns how far a label is past the ends of its slice, in radians, or 0 if it's beside it. */
export function getAngleOutside(
  { start, end }: SliceLabel,
  { angle }: Pick<LabelPlace, "angle">,
): number {
  return Math.max(0, start - angle, angle - end);
}

/** Returns where a line from a slice meets its label: the middle of a side, or else above or below. */
export function getLineEnd(
  { width, height }: SliceLabel,
  { x, y }: LabelPlace,
  to: { readonly x: number; readonly y: number },
): { x: number; y: number } {
  const clamp = (value: number, middle: number, size: number) =>
    middle - size / 2 + size * clampUnit((value - middle) / (size || 1) + 0.5);
  const end = { x: clamp(to.x, x, width), y: clamp(to.y, y, height) };
  const beside = clampUnit(Math.abs(to.x - end.x) / (height / 2 || 1));
  return { x: end.x, y: lerp(end.y, y, beside) };
}
