import type { CanvasRenderingContext2D as SkiaCanvasRenderingContext2D } from "skia-canvas";

import {
  CanvasContextType,
  NodeCanvasContext,
} from "../../renderer/browser-canvas/types/UnifiedCanvasContext";

export function getUnifiedContext(context: SkiaCanvasRenderingContext2D): NodeCanvasContext {
  return {
    type: CanvasContextType.Node,
    context: context as unknown as NodeCanvasContext["context"],
  };
}
