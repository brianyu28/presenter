import type { Position } from "../../../types/Position";

export const CanvasContextType = {
  Browser: "browser",
  Node: "node",
} as const;

export type CanvasContextType = (typeof CanvasContextType)[keyof typeof CanvasContextType];

/** Where a separate layer goes, like one for objects that fade together. */
export interface LayerPlacement {
  readonly ctx: UnifiedCanvasContext;
  readonly opacity: number;
  /** Where the layer's top left corner goes, in canvas pixels. */
  readonly origin: Position;
}

export interface BrowserCanvasContext {
  readonly type: typeof CanvasContextType.Browser;
  readonly context: CanvasRenderingContext2D;

  /** Whether it's a picture of a slide, like a thumbnail, rather than where slides are presented. */
  readonly isPreview?: boolean | undefined;

  /**
   * How many more separate layers can be drawn in this frame, since they take time. One that covers
   * part of the slide counts as part of a layer. There's no limit if omitted.
   */
  readonly layerBudget?: { remaining: number } | undefined;

  /** The canvas that this one is drawn onto, if it's a separate layer. */
  readonly layerOf?: LayerPlacement | undefined;
}

/**
 * A context from `skia-canvas`, which follows the browser's API. Uses the browser's type so that
 * only exports need `skia-canvas` to be installed.
 */
export interface NodeCanvasContext {
  readonly type: typeof CanvasContextType.Node;
  readonly context: CanvasRenderingContext2D & {
    fontVariant: string;
    /** Draws a canvas like `drawImage`, but keeps its shapes as shapes in PDFs */
    drawCanvas(canvas: HTMLCanvasElement, x: number, y: number): void;
  };

  /** Exports have time for any number of layers, so there's usually no limit. */
  readonly layerBudget?: { remaining: number } | undefined;

  readonly layerOf?: LayerPlacement | undefined;
}

/**
 * A unified CanvasRenderingContext2D type that works in both browser and Node.js environments.
 */
export type UnifiedCanvasContext = BrowserCanvasContext | NodeCanvasContext;
