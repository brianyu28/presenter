import { Path } from "../../../objects/Path";

/** Returns how much larger a path is drawn than it is in its viewbox. */
export function getPathScale({ height, viewboxHeight, viewboxWidth, width }: Path) {
  return {
    // The viewbox of a straight line can be flat, which leaves nothing to scale
    scaleX: viewboxWidth === 0 ? 1 : width / viewboxWidth,
    scaleY: viewboxHeight === 0 ? 1 : height / viewboxHeight,
  };
}
