import { BoundingBox } from "../../types/BoundingBox";

/** Whether boxes share more than a sliver. A box with no width, like a blank line's, can too. */
export function isOverlapping(first: BoundingBox, second: BoundingBox): boolean {
  const sliver = 1;
  return (
    first.origin.x < second.origin.x + second.size.width - sliver &&
    first.origin.x + first.size.width > second.origin.x + sliver &&
    first.origin.y < second.origin.y + second.size.height - sliver &&
    first.origin.y + first.size.height > second.origin.y + sliver
  );
}
