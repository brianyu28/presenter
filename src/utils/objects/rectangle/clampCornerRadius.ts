import { Size } from "../../../types/Size";
import { clamp } from "../../core/clamp";

/** Limits a corner radius to the largest one that fits within a rectangle. */
export function clampCornerRadius(cornerRadius: number, size: Size): number {
  return clamp(cornerRadius, 0, Math.min(size.width, size.height) / 2);
}
