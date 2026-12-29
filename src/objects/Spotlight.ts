import type { ComputedObject } from "../computed/defineObject";
import { defineMark, MarkedArea } from "../computed/markedArea";
import { Color } from "../types/Color";
import { Dimming } from "./Dimming";

export interface SpotlightProps extends MarkedArea {
  /** Overlay color; its alpha controls maximum dimming while opacity controls visibility. */
  readonly color: Color;
  readonly cornerRadius: number;
}

export type Spotlight = ComputedObject<SpotlightProps>;

/**
 * Dims the full slide, apart from a box around other objects, like `Spotlight({ around: phone })`,
 * which follows them. Animating `around` moves it to another object. Without `around`, the box is
 * where `x`, `y`, `width` and `height` put it.
 */
export const Spotlight = /* @__PURE__ */ defineMark<SpotlightProps>({
  type: "Spotlight",
  defaults: {
    color: /* @__PURE__ */ Color(0, 0, 0, 0.8),
    cornerRadius: 50,
  },
  draw: (box, { color, cornerRadius }) => Dimming({ ...box, color, cornerRadius }),
});
