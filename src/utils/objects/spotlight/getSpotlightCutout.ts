import { Spotlight } from "../../../objects/Spotlight";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../layout/getBoundingBox";
import { clampCornerRadius } from "../rectangle/clampCornerRadius";

export function getSpotlightCutout(spotlight: Spotlight) {
  const { origin, size } = getBoundingBox(
    Position({ x: spotlight.x, y: spotlight.y }),
    spotlight.anchor,
    Size({ width: spotlight.width, height: spotlight.height }),
  );

  return {
    origin,
    size,
    cornerRadius: clampCornerRadius(spotlight.cornerRadius, size),
  };
}
