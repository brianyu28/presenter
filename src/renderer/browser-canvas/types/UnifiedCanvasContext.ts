export const CanvasContextType = {
  Browser: "browser",
  Node: "node",
} as const;

export type CanvasContextType = (typeof CanvasContextType)[keyof typeof CanvasContextType];

export interface BrowserCanvasContext {
  readonly type: typeof CanvasContextType.Browser;
  readonly context: CanvasRenderingContext2D;
}

/**
 * A context from `skia-canvas`, which follows the browser's API. Uses the browser's type so that
 * only exports need `skia-canvas` to be installed.
 */
export interface NodeCanvasContext {
  readonly type: typeof CanvasContextType.Node;
  readonly context: CanvasRenderingContext2D & { fontVariant: string };
}

/**
 * A unified CanvasRenderingContext2D type that works in both browser and Node.js environments.
 */
export type UnifiedCanvasContext = BrowserCanvasContext | NodeCanvasContext;
