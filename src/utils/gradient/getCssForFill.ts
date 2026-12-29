import { Fill } from "../../types/Fill";
import { getRgbStringForColor } from "../color/getRgbStringForColor";
import { getColorStops } from "./colorStops";
import { isGradient } from "./fill";

/** Returns a fill as a CSS `background`, which looks the same as it does on a canvas. */
export function getCssForFill(fill: Fill): string {
  if (!isGradient(fill)) {
    return getRgbStringForColor(fill);
  }
  const stops = getColorStops(fill).map(
    ({ color, position }) => `${getRgbStringForColor(color)} ${position * 100}%`,
  );
  // An angle of 0 goes up in CSS
  return `linear-gradient(${fill.angle + 90}deg, ${stops.join(", ")})`;
}
