import type { ExpandOptions } from "../../../computed/expandComputedObject";
import { BoundingBox } from "../../../types/BoundingBox";
import { Size } from "../../../types/Size";
import { Slide } from "../../../types/Slide";
import { SlideObject } from "../../../types/SlideObject";
import { ObjectPlace } from "../../../utils/layout/objectPlace";
import type { HandlerLayer } from "../utils/handlers/HandlerLayer";
import type { VideoPlayers } from "../utils/videos/VideoPlayers";
import type { WebViewLayers } from "../utils/webViews/WebViewLayers";
import { UnifiedCanvasContext } from "./UnifiedCanvasContext";
import { UnifiedImage } from "./UnifiedImage";
import { UnifiedPath2D } from "./UnifiedPath2D";

export interface BrowserCanvasObjectRendererArgs<T extends SlideObject> {
  /** What to draw on, which is already turned and scaled for the object */
  readonly ctx: UnifiedCanvasContext;
  readonly object: T;
  /** Stable object reference before animations are applied, needed for 3D animation */
  readonly originalObject: SlideObject;
  /** Where the object is drawn, including how `ctx` was changed for it */
  readonly place: ObjectPlace;
  /** The part of the slide that the object can be seen in, which is less of it inside a mask */
  readonly visibleBox: BoundingBox;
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
   * Loads an image that hasn't loaded yet, and draws the slide again once it's ready. `path` is for
   * one that wasn't known about before, like one that a live value chose, or `null` if there isn't a
   * path. It's the same as `id` by default. Exports can't wait for an image, so they don't have this.
   */
  readonly loadMissingImage?: ((id: string, path?: string | null) => void) | undefined;
  /** Shows web views live. Exports, which only have pictures of slides, don't have this. */
  readonly webViews?: Pick<WebViewLayers, "show"> | undefined;
  /** Plays videos. Exports and previews, which only have pictures of slides, don't have this. */
  readonly videos?: Pick<VideoPlayers, "show"> | undefined;
  /** Told about objects with handlers or links, where those can be clicked. */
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
