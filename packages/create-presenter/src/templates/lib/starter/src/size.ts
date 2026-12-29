import { getSizingFunctions, Size } from "presenter";

export const size = Size({ width: 3840, height: 2160 });
export const { centered, centeredAt, position, scaleX, scaleY } = getSizingFunctions(size);
