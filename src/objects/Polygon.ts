import { LiveProps } from "../live/values/LiveValue";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { Fill } from "../types/Fill";
import { ObjectType } from "../types/ObjectType";
import { Position } from "../types/Position";
import { SlideObject } from "../types/SlideObject";
import { defined } from "../utils/core/defined";

export interface Polygon extends SlideObject {
  readonly objectType: typeof ObjectType.POLYGON;
  readonly strokeColor: Color;
  readonly strokeWidth: number;
  readonly drawn: number;
  readonly points: readonly Position[];
  readonly fillColor: Fill;
}

export function Polygon(props: LiveProps<Polygon> | null = null): Polygon {
  return SlideObject({
    objectType: ObjectType.POLYGON,
    strokeColor: DEFAULT_COLOR,
    strokeWidth: 0,
    drawn: 1,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ],
    fillColor: DEFAULT_COLOR,
    ...defined(props as Partial<Polygon> | null),
  });
}
