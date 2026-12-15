import type { Bounds, Point } from "./hitTesting";

export type Edge = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Returns how far to move each box so that an edge of each of them, or its center, lines up. */
export function getAlignment(boxes: Bounds[], edge: Edge): Point[] {
  const isX = edge === "left" || edge === "center" || edge === "right";
  const spans = boxes.map((box) => getSpan(box, isX ? "x" : "y"));
  const start = Math.min(...spans.map((span) => span.start));
  const end = Math.max(...spans.map((span) => span.start + span.size));
  return spans.map((span) => {
    const distance =
      edge === "left" || edge === "top"
        ? start - span.start
        : edge === "right" || edge === "bottom"
          ? end - (span.start + span.size)
          : (start + end) / 2 - (span.start + span.size / 2);
    return isX ? { x: distance, y: 0 } : { x: 0, y: distance };
  });
}

/** Returns how far to move each box to space them out evenly, between the ones at either end. */
export function getDistribution(boxes: Bounds[], axis: "x" | "y"): Point[] {
  const spans = boxes.map((box, index) => ({ index, ...getSpan(box, axis) }));
  const sorted = spans.toSorted((a, b) => a.start + a.size / 2 - (b.start + b.size / 2));
  const first = sorted[0]!;
  const last = sorted.at(-1)!;
  const totalSize = sorted.reduce((sum, { size }) => sum + size, 0);
  const gap = (last.start + last.size - first.start - totalSize) / (sorted.length - 1);
  const movements = boxes.map(() => ({ x: 0, y: 0 }));
  let position = first.start;
  for (const { index, size, start } of sorted) {
    movements[index]![axis] = position - start;
    position += size + gap;
  }
  return movements;
}

function getSpan(box: Bounds, axis: "x" | "y"): { start: number; size: number } {
  return axis === "x" ? { start: box.x, size: box.width } : { start: box.y, size: box.height };
}
