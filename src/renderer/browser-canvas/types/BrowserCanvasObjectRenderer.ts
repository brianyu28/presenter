import type { ExpandOptions } from "../../../computed/expandComputedObject";
import { Size } from "../../../types/Size";
import { Slide } from "../../../types/Slide";
import { SlideObject } from "../../../types/SlideObject";
import type { HandlerLayer } from "../utils/handlers/HandlerLayer";
import type { WebViewLayers } from "../utils/webViews/WebViewLayers";
import { UnifiedCanvasContext } from "./UnifiedCanvasContext";
import { UnifiedImage } from "./UnifiedImage";
import { UnifiedPath2D } from "./UnifiedPath2D";

export interface BrowserCanvasObjectRendererArgs<T extends SlideObject> {
  readonly ctx: UnifiedCanvasContext;
  readonly object: T;
  /** Stable object reference before animations are applied, needed for 3D animation */
  readonly originalObject: SlideObject;
  /** The object made with `defineObject` that made this one while drawing, if one did */
  readonly drawnBy?: SlideObject | undefined;
  readonly opacity: number;
  readonly renderScale: number;
  readonly slideSize: Size;

  /** The slide being drawn, and which of its builds */
  readonly slide: Slide;
  readonly buildIndex: number;

  readonly imageById: Record<string, UnifiedImage>;
  /**
   * Starts loading an image that wasn't known about before, like one that a live value chose, and
   * draws the slide again once it's ready. Exports can't wait for one, so they don't have this.
   */
  readonly loadMissingImage?: ((path: string) => void) | undefined;
  /** Shows web views live. Exports, which only have pictures of slides, don't have this. */
  readonly webViews?: Pick<WebViewLayers, "show"> | undefined;
  /** Puts something to click over objects that have handlers, only where they're presented. */
  readonly handlers?: Pick<HandlerLayer, "add"> | undefined;
  readonly createPath2D: (path?: string) => UnifiedPath2D;
  /**
   * Returns the current animated state for an original slide object reference.
   * Needed for ThreeScene to access animated state of child meshes.
   */
  readonly getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined;
  /** Returns how to go from the coordinates that one object is in to those that another is in. */
  readonly getTransform?: ExpandOptions["getTransform"];
  readonly renderObject: (
    object: SlideObject,
    overallOpacity: number,
    ctx?: UnifiedCanvasContext,
  ) => void;
}

export type BrowserCanvasObjectRenderer<T extends SlideObject> = (
  args: BrowserCanvasObjectRendererArgs<T>,
) => void;
