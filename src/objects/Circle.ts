import { LiveProps } from "../live/values/LiveValue";
import { Anchor } from "../types/Anchor";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { Fill } from "../types/Fill";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { defined } from "../utils/core/defined";

const DEFAULT_CIRCLE_RADIUS = 50;

export interface Circle extends SlideObject {
  readonly objectType: typeof ObjectType.CIRCLE;
  /** Which point of the circle sits at `(x, y)`, which is its center by default */
  readonly anchor: Anchor;
  readonly strokeColor: Color;
  readonly strokeWidth: number;
  readonly drawn: number;
  readonly fillColor: Fill;
  readonly radius: number;
  readonly x: number;
  readonly y: number;
}

export function Circle(props: LiveProps<Circle> | null = null): Circle {
  return SlideObject({
    objectType: ObjectType.CIRCLE,
    anchor: Anchor.CENTER,
    strokeColor: DEFAULT_COLOR,
    strokeWidth: 0,
    drawn: 1,
    fillColor: DEFAULT_COLOR,
    radius: DEFAULT_CIRCLE_RADIUS,
    x: 0,
    y: 0,
    ...defined(props as Partial<Circle> | null),
  });
}
