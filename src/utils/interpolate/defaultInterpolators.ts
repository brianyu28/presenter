import { Interpolator } from "../../types/Interpolator";
import { interpolateFallback } from "./interpolateFallback";
import { interpolateFill } from "./interpolateFill";
import { interpolateNumber } from "./interpolateNumber";

export const DEFAULT_INTERPOLATORS: Interpolator<any>[] = [
  interpolateNumber,
  interpolateFill,
  interpolateFallback,
];
