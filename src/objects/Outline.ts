import type { ComputedObject } from "../computed/defineObject";
import { defineMark, MarkedArea } from "../computed/markedArea";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { Fill } from "../types/Fill";
import { Rectangle } from "./Rectangle";

export interface OutlineProps extends MarkedArea {
  readonly strokeColor: Color;
  readonly strokeWidth: number;
  readonly drawn: number;
  readonly fillColor: Fill;
  readonly cornerRadius: number;
}

export type Outline = ComputedObject<OutlineProps>;

/**
 * A box around other objects, like `Outline({ around: phone })`, which follows them. Animating
 * `around` moves it to another object. Like a connected line, it follows what's there, so a group's
 * size doesn't count it. Without `around`, it's where `x`, `y`, `width` and `height` put it.
 */
export const Outline = /* @__PURE__ */ defineMark<OutlineProps>({
  type: "Outline",
  defaults: {
    strokeColor: DEFAULT_COLOR,
    strokeWidth: 10,
    drawn: 1,
    fillColor: Color.TRANSPARENT,
    cornerRadius: 0,
  },
  draw: (box, { cornerRadius, drawn, fillColor, strokeColor, strokeWidth }) =>
    Rectangle({ ...box, cornerRadius, drawn, fillColor, strokeColor, strokeWidth }),
});
