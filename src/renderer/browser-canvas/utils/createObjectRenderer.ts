import { COMPUTED_OBJECT_RENDERER, isComputedObject } from "../../../computed/defineObject";
import { resolveLiveProps } from "../../../live/values/resolveLiveValues";
import { SlideObject } from "../../../types/SlideObject";
import { getMorphState, MorphState } from "../../../utils/animate/morphState";
import { warnOnce } from "../../../utils/core/warnOnce";
import type { SlideReader } from "../../../utils/presentation/SlideReader";
import {
  BrowserCanvasObjectRenderer,
  BrowserCanvasObjectRendererArgs,
} from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { drawMorph } from "./morph/drawMorph";
import { RenderObjectError } from "./RenderObjectError";

type SharedRendererArgs = Pick<
  BrowserCanvasObjectRendererArgs<SlideObject>,
  | "buildIndex"
  | "createPath2D"
  | "getCurrentObject"
  | "getTransform"
  | "handlers"
  | "imageById"
  | "loadMissingImage"
  | "renderScale"
  | "slide"
  | "slideSize"
  | "webViews"
>;

export interface ObjectRendererOptions extends SharedRendererArgs {
  readonly objectRenderers: Record<string, BrowserCanvasObjectRenderer<any>>;

  /**
   * Returns how to find objects as they were at another time, given their state then, for ones that
   * morph into others. Without this, they're found as if they aren't in groups.
   */
  readonly readHeld?: (objectState: MorphState["objectState"]) => HeldReader;

  /** Objects to leave out, such as those that have already failed to render */
  readonly skippedObjects?: ReadonlySet<SlideObject>;
}

/** Finds how objects were at a time, and where. */
export type HeldReader = Pick<
  SlideReader,
  "getCurrentObject" | "getParentClip" | "getParentOpacity" | "getTransform"
>;

/** Returns a function that draws an object, along with any objects it contains, to a canvas. */
export function createObjectRenderer(options: ObjectRendererOptions) {
  const { objectRenderers, skippedObjects, ...sharedArgs } = options;
  return (originalObject: SlideObject, opacity: number, ctx: UnifiedCanvasContext): void =>
    renderObject(originalObject, opacity, ctx);

  /** `drawnBy` is the computed object that drew this, if one did, which can make it anew each time. */
  function renderObject(
    originalObject: SlideObject,
    opacity: number,
    ctx: UnifiedCanvasContext,
    drawnBy?: SlideObject,
  ): void {
    const slideObject = sharedArgs.getCurrentObject(originalObject);
    const object =
      slideObject ?? (drawnBy !== undefined ? resolveLiveProps(originalObject) : undefined);
    if (object === undefined || skippedObjects?.has(originalObject)) {
      return;
    }

    const isComputed = isComputedObject(originalObject);
    const objectRenderer =
      objectRenderers[originalObject.objectType] ??
      (isComputed ? objectRenderers[COMPUTED_OBJECT_RENDERER] : undefined);
    if (objectRenderer === undefined) {
      warnOnce(`No renderer for objects of type "${originalObject.objectType}"`);
      return;
    }

    try {
      const morph = getMorphState(object);
      if (morph !== null) {
        drawMorph({ ctx, morph, opacity, options, originalObject });
        return;
      }
      const args: BrowserCanvasObjectRendererArgs<SlideObject> = {
        ...sharedArgs,
        ctx,
        // One that the slide already has, like an item in a grid, isn't made anew
        drawnBy: slideObject === undefined ? drawnBy : undefined,
        object,
        opacity,
        originalObject,
        renderObject: (child, childOpacity, childContext = ctx) =>
          renderObject(
            child,
            childOpacity,
            childContext,
            drawnBy ?? (isComputed ? originalObject : undefined),
          ),
      };
      if (object.onClick || object.onDrag) {
        sharedArgs.handlers?.add(args);
      }
      objectRenderer(args);
    } catch (error) {
      // Report the innermost object that failed, rather than the groups that contain it. Objects that
      // a computed object drew are made anew each time, so it's reported instead, to be left out.
      throw error instanceof RenderObjectError &&
        sharedArgs.getCurrentObject(error.object) !== undefined
        ? error
        : new RenderObjectError(originalObject, error);
    }
  }
}
