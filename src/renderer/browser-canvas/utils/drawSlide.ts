import { BoundingBox } from "../../../types/BoundingBox";
import { Presentation } from "../../../types/Presentation";
import { getShownSlides } from "../../../utils/presentation/getShownSlides";
import { SlideReader } from "../../../utils/presentation/SlideReader";
import { getBackgroundColor } from "../../../utils/slide/getBackgroundColor";
import { getSlideTransition } from "../../../utils/transition/getSlideTransition";
import { getTransitionSlide } from "../../../utils/transition/getTransitionSlide";
import { atMoment, HandSetValues } from "../../../variables/getVariableMoment";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { createObjectRenderer, ObjectRendererOptions } from "./createObjectRenderer";
import { getFillStyle } from "./getFillStyle";

interface Args extends Pick<
  ObjectRendererOptions,
  | "createPath2D"
  | "handlers"
  | "imageById"
  | "loadMissingImage"
  | "objectRenderers"
  | "skippedObjects"
  | "videos"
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

  /** Values that variables were set to by hand. Exports only have what builds set them to. */
  readonly handSetValues?: HandSetValues | undefined;
}

/**
 * Draws a slide's background and objects. Used for presenting and for every canvas-based export.
 * Throws a `RenderObjectError` if an object can't be rendered.
 */
export function drawSlide({ handSetValues, ...args }: Args): void {
  atMoment(args.presentation, args, () => drawSlideObjects(args), handSetValues);
}

function drawSlideObjects({
  ctx,
  presentation,
  slideIndex,
  buildIndex,
  buildTime = null,
  resolution = 1,
  scale = 1,
  ...options
}: Omit<Args, "handSetValues">): void {
  const { size } = presentation;
  const slides = getShownSlides(presentation);
  const slide = slides[slideIndex];
  if (slide === undefined) {
    return;
  }
  const previousSlide = slides[slideIndex - 1];
  const transitionTime = buildIndex === 0 ? buildTime : null;
  const transition = transitionTime !== null ? getSlideTransition(presentation, slideIndex) : null;
  const drawnSlide =
    transition !== null && previousSlide !== undefined
      ? getTransitionSlide(previousSlide, slide, transition, {
          backgroundColor: presentation.backgroundColor,
          ctx,
          imageById: options.imageById,
          slideSize: size,
        })
      : slide;
  const { getCurrentObject, getTransform, readHeld } = new SlideReader({
    ctx,
    imageById: options.imageById,
    slideSize: size,
    slide: drawnSlide,
    buildIndex: drawnSlide === slide ? buildIndex : 1,
    buildTime,
  });
  const renderObject = createObjectRenderer({
    ...options,
    buildIndex,
    getCurrentObject,
    getTransform,
    readHeld,
    renderScale: resolution * scale,
    slide,
    slideSize: size,
  });

  ctx.context.save();
  ctx.context.scale(resolution, resolution);

  const backgroundColor =
    drawnSlide.backgroundColor ?? getBackgroundColor(presentation, slideIndex, transitionTime);
  ctx.context.fillStyle = getFillStyle(ctx.context, backgroundColor, 1, () =>
    BoundingBox({ size }),
  );
  // Up to a pixel more than the slide, since a canvas can only have a whole number of them
  ctx.context.fillRect(0, 0, size.width + 1 / resolution, size.height + 1 / resolution);

  ctx.context.translate((size.width * (1 - scale)) / 2, (size.height * (1 - scale)) / 2);
  ctx.context.scale(scale, scale);

  for (const object of drawnSlide.objects) {
    renderObject(object, 1, ctx);
  }

  ctx.context.restore();
}
