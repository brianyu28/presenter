import { Presentation } from "../../../types/Presentation";
import { Slide } from "../../../types/Slide";
import { SlideObject } from "../../../types/SlideObject";
import { getRgbStringForColor } from "../../../utils/color/getRgbStringForColor";
import { getObjectState } from "../../../utils/presentation/getObjectState";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { createObjectRenderer, ObjectRendererOptions } from "./createObjectRenderer";

interface Args extends Pick<
  ObjectRendererOptions,
  "createPath2D" | "imageById" | "loadMissingImage" | "objectRenderers" | "skippedObjects"
> {
  readonly ctx: UnifiedCanvasContext;
  readonly presentation: Presentation;
  readonly slide: Slide;
  readonly buildIndex: number;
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
  slide,
  buildIndex,
  buildTime = null,
  resolution = 1,
  scale = 1,
  ...options
}: Args): void {
  const { backgroundColor, size } = presentation;
  const objectState = getObjectState({ slide, buildIndex, buildTime });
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

  for (const object of slide.objects) {
    renderObject(object, 1, ctx);
  }

  ctx.context.restore();
}
