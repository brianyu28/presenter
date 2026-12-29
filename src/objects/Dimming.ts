import { Color } from "../types/Color";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";

/** What a `Spotlight` draws: a color over everything, whatever it's in, apart from a box. */
export interface Dimming extends SlideObject {
  readonly objectType: typeof ObjectType.DIMMING;
  readonly color: Color;
  readonly cornerRadius: number;
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export function Dimming(
  props: Pick<Dimming, "color" | "cornerRadius" | "height" | "opacity" | "width" | "x" | "y">,
): Dimming {
  return SlideObject({ objectType: ObjectType.DIMMING, ...props });
}
