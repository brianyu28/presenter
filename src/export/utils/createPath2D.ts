import { Path2DType, UnifiedPath2D } from "../../renderer/browser-canvas/types/UnifiedPath2D";
import { getSkiaCanvas } from "./exportPackages";

export function createPath2D(pathData?: string | undefined): UnifiedPath2D {
  const { Path2D: SkiaPath2D } = getSkiaCanvas();
  return {
    type: Path2DType.Node,
    path: new SkiaPath2D(pathData) as unknown as Path2D,
  };
}
