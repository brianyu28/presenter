import { Presentation } from "../../../types/Presentation";
import { SlideObject } from "../../../types/SlideObject";
import { getRgbStringForColor } from "../../../utils/color/getRgbStringForColor";
import { getObjectState } from "../../../utils/presentation/getObjectState";
import { getSlideTransition } from "../../../utils/transition/getSlideTransition";
import { getTransitionSlide } from "../../../utils/transition/getTransitionSlide";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { createObjectRenderer, ObjectRendererOptions } from "./createObjectRenderer";

interface Args extends Pick<
  ObjectRendererOptions,
  | "createPath2D"
  | "imageById"
  | "loadMissingImage"
  | "objectRenderers"
  | "skippedObjects"
  | "webViews"
> {
  readonly ctx: UnifiedCanvasContext;
  readonly presentation: Presentation;
  readonly slideIndex: number;
  readonly buildIndex: number;
  /**
   * How far into the build it is, in milliseconds, or `null` once it has finished. With a
   * `buildIndex` of 0, it's how far into the transition from the slide before.
   */
  readonly buildTime?: number | null;

  /** Canvas pixels per slide pixel */
  readonly resolution?: number;

  /** Size of the slide's contents, which are centered on its background */
  readonly scale?: number;
}

/**
 * Draws a slide's background and objects. Used for presenting and for every canvas-based export.
 * Throws a `RenderObjectError` if an object can't be rendered.
 */
export function drawSlide({
  ctx,
  presentation,
  slideIndex,
  buildIndex,
  buildTime = null,
  resolution = 1,
  scale = 1,
  ...options
}: Args): void {
  const { backgroundColor, size } = presentation;
  const slide = presentation.slides[slideIndex];
  if (slide === undefined) {
    return;
  }
  const previousSlide = presentation.slides[slideIndex - 1];
  const transition =
    buildIndex === 0 && buildTime !== null ? getSlideTransition(presentation, slideIndex) : null;
  const drawnSlide =
    transition !== null && previousSlide !== undefined
      ? getTransitionSlide(previousSlide, slide, transition, {
          ctx,
          imageById: options.imageById,
          slideSize: size,
        })
      : slide;
  const objectState = getObjectState({
    slide: drawnSlide,
    buildIndex: drawnSlide === slide ? buildIndex : 1,
    buildTime,
  });
  const renderObject = createObjectRenderer({
    ...options,
    buildIndex,
    getCurrentObject: <T extends SlideObject>(object: T) =>
      objectState.get(object) as T | undefined,
    renderScale: resolution * scale,
    slide,
    slideSize: size,
  });

  ctx.context.save();
  ctx.context.scale(resolution, resolution);

  ctx.context.fillStyle = getRgbStringForColor(backgroundColor);
  ctx.context.fillRect(0, 0, size.width, size.height);

  ctx.context.translate((size.width * (1 - scale)) / 2, (size.height * (1 - scale)) / 2);
  ctx.context.scale(scale, scale);

  for (const object of drawnSlide.objects) {
    renderObject(object, 1, ctx);
  }

  ctx.context.restore();
}
