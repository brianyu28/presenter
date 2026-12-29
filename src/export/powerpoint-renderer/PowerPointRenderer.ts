import { mkdir } from "fs/promises";
import path from "path";
import type pptxgen from "pptxgenjs";

import { COMPUTED_OBJECT_RENDERER, isComputedObject } from "../../computed/defineObject";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { UnifiedCanvasContext } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { createObjectRenderer } from "../../renderer/browser-canvas/utils/createObjectRenderer";
import { DEFAULT_OBJECT_RENDERERS as DEFAULT_CANVAS_OBJECT_RENDERERS } from "../../renderer/browser-canvas/utils/defaultObjectRenderers";
import { BoundingBox } from "../../types/BoundingBox";
import { Presentation } from "../../types/Presentation";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { isFlat } from "../../utils/layout/affine";
import { getObjectPlace } from "../../utils/objects/objectKinds";
import { getImageUrlById } from "../../utils/presentation/getImageUrlById";
import { getShownSlides } from "../../utils/presentation/getShownSlides";
import { prepareObjects } from "../../utils/presentation/prepareObjects";
import { SlideReader } from "../../utils/presentation/SlideReader";
import { warnAboutPresentation } from "../../utils/presentation/warnAboutPresentation";
import { getBackgroundColor } from "../../utils/slide/getBackgroundColor";
import { getKeySlideBuildIndices } from "../../utils/slide/getKeySlideBuildIndices";
import { getSpeakerNotesForBuildRange } from "../../utils/slide/getSpeakerNotes";
import { atMoment } from "../../variables/getVariableMoment";
import { createCanvasElement } from "../utils/createCanvasElement";
import { createPath2D } from "../utils/createPath2D";
import { loadPowerPoint } from "../utils/exportPackages";
import { getImagePath } from "../utils/getImagePath";
import { getUnifiedContext } from "../utils/getUnifiedContext";
import { loadPresentationImages } from "../utils/loadPresentationImages";
import { DEFAULT_OBJECT_TRANSFORM, ObjectTransform } from "./types/ObjectTransform";
import { PowerPointObjectRenderer } from "./types/PowerPointObjectRenderer";
import { PowerPointRendererProps } from "./types/PowerPointRendererProps";
import {
  POWERPOINT_RENDERER_DEFAULT_STATE,
  PowerPointRendererState,
} from "./types/PowerPointRendererState";
import { correctPowerPointFile } from "./utils/correctPowerPointFile";
import { DEFAULT_OBJECT_RENDERERS, renderObjectAsImage } from "./utils/defaultObjectRenderers";
import { getContentBounds } from "./utils/getContentBounds";
import { getInnerTransform } from "./utils/getInnerTransform";
import { getPlainNotes } from "./utils/getPlainNotes";
import { getPptxBounds } from "./utils/getPptxBounds";
import { getPptxFillColor } from "./utils/getPptxFillColor";
import { getInchesFromPixels } from "./utils/getUnitsFromPixels";
import { removeInvalidCharacters } from "./utils/removeInvalidCharacters";

const LAYOUT_NAME = "PRESENTER";

/** Resolution for finding where an object is drawn, as a fraction of the presentation's size */
const PREVIEW_RESOLUTION = 1 / 8;

export class PowerPointRenderer {
  props: PowerPointRendererProps;
  state: PowerPointRendererState;

  constructor(props: Partial<PowerPointRendererProps>) {
    const { canvasObjectRenderers, objectRenderers, ...rest } = props;
    this.props = {
      presentation: Presentation(),
      objectRenderers: {
        ...DEFAULT_OBJECT_RENDERERS,
        ...objectRenderers,
      },
      canvasObjectRenderers: {
        ...DEFAULT_CANVAS_OBJECT_RENDERERS,
        ...canvasObjectRenderers,
      },
      pixelsPerInch: 384,
      resourcePathPrefix: "",
      ...rest,
    };
    this.state = { ...POWERPOINT_RENDERER_DEFAULT_STATE };
  }

  async save(filename: string): Promise<void> {
    const powerpoint = await loadPowerPoint();
    const { presentation, pixelsPerInch, resourcePathPrefix } = this.props;
    warnAboutPresentation(presentation);
    await prepareObjects(presentation);

    this.state = {
      imageById: await loadPresentationImages(presentation, resourcePathPrefix),
      imagePathById: Object.fromEntries(
        Object.entries(getImageUrlById(presentation)).map(([id, source]) => [
          id,
          getImagePath(source, resourcePathPrefix),
        ]),
      ),
    };

    // Canvas used for measuring text, not for render output
    const canvas = createCanvasElement(presentation.size);
    const context = getUnifiedContext(canvas.getContext("2d"));

    powerpoint.title = removeInvalidCharacters(presentation.title);
    powerpoint.defineLayout({
      name: LAYOUT_NAME,
      width: getInchesFromPixels(presentation.size.width, pixelsPerInch),
      height: getInchesFromPixels(presentation.size.height, pixelsPerInch),
    });
    powerpoint.layout = LAYOUT_NAME;

    for (let slideIndex = 0; slideIndex < presentation.slides.length; slideIndex++) {
      const slide = presentation.slides[slideIndex];
      if (slide === undefined) {
        continue;
      }

      const keyBuildIndices = getKeySlideBuildIndices(slide);
      for (const buildIndex of keyBuildIndices) {
        atMoment(presentation, { slideIndex, buildIndex }, () =>
          this.addSlide(powerpoint, context, slideIndex, buildIndex),
        );
      }
    }

    correctPowerPointFile(powerpoint);
    await mkdir(path.dirname(filename), { recursive: true });
    await powerpoint.writeFile({ fileName: filename });
  }

  addSlide(
    powerpoint: pptxgen,
    context: UnifiedCanvasContext,
    slideIndex: number,
    buildIndex: number,
  ): void {
    const { canvasObjectRenderers, objectRenderers, presentation, pixelsPerInch } = this.props;
    const { imageById, imagePathById } = this.state;
    const slide = getShownSlides(presentation)[slideIndex];
    if (slide === undefined) {
      return;
    }

    const { getCurrentObject, getTransform } = new SlideReader({
      ctx: context,
      imageById,
      slideSize: presentation.size,
      slide,
      buildIndex,
      buildTime: null,
    });

    const pptxSlide = powerpoint.addSlide();
    pptxSlide.background = getPptxFillColor(getBackgroundColor(presentation, slideIndex));

    // Include the notes for any builds since the previous PowerPoint slide
    const previousBuildIndex =
      getKeySlideBuildIndices(slide)
        .filter((keyBuildIndex) => keyBuildIndex < buildIndex)
        .at(-1) ?? -1;
    const notes = getSpeakerNotesForBuildRange(slide, previousBuildIndex + 1, buildIndex);
    if (notes !== null) {
      pptxSlide.addNotes(removeInvalidCharacters(getPlainNotes(notes)));
    }

    const drawnSlide = slide;
    function drawToCanvas(
      object: SlideObject,
      transform: ObjectTransform,
      opacity: number,
      { origin, size }: BoundingBox,
      resolution: number,
    ) {
      const canvas = createCanvasElement(
        Size({
          width: Math.ceil(size.width * resolution),
          height: Math.ceil(size.height * resolution),
        }),
      );
      const canvasContext = canvas.getContext("2d");
      canvasContext.scale(resolution, resolution);
      canvasContext.translate(transform.translateX - origin.x, transform.translateY - origin.y);
      canvasContext.scale(transform.scale, transform.scale);

      const drawObject = createObjectRenderer({
        buildIndex,
        createPath2D,
        // PowerPoint renderers can also draw objects of their own that aren't on the slide
        getCurrentObject: (object) => getCurrentObject(object) ?? object,
        getTransform,
        imageById,
        objectRenderers: canvasObjectRenderers,
        renderScale: resolution,
        slide: drawnSlide,
        slideSize: presentation.size,
      });
      drawObject(object, opacity, getUnifiedContext(canvasContext));
      return canvas;
    }

    // The computed object being added, whose `draw` makes objects that aren't on the slide
    let computedObject: SlideObject | null = null;

    function renderAsImage(object: SlideObject, transform: ObjectTransform, opacity: number) {
      // Draw the whole slide at a low resolution to find the object, and then draw just that part
      const slideBounds = BoundingBox({ size: presentation.size });
      const bounds = getContentBounds(
        drawToCanvas(object, transform, opacity, slideBounds, PREVIEW_RESOLUTION),
        PREVIEW_RESOLUTION,
      );
      if (bounds === null) {
        return;
      }

      // What a computed object draws is part of it, like a bar of a chart
      const described = getCurrentObject(object) ?? computedObject ?? object;
      const { description } = resolveLiveProps(object);
      pptxSlide.addImage({
        ...getPptxBounds(bounds, pixelsPerInch),
        altText: removeInvalidCharacters(
          description ?? described.description ?? described.objectType,
        ),
        data: drawToCanvas(object, transform, opacity, bounds, 1).toDataURL("png"),
      });
    }

    function renderObject(object: SlideObject, transform: ObjectTransform, opacity: number) {
      const currentObject =
        getCurrentObject(object) ??
        (computedObject !== null ? resolveLiveProps(object) : undefined);
      if (currentObject === undefined) {
        return;
      }

      const isComputed = isComputedObject(object);
      const objectRenderer =
        objectRenderers[object.objectType] ??
        (isComputed ? objectRenderers[COMPUTED_OBJECT_RENDERER] : undefined) ??
        renderObjectAsImage;
      const outerObject = computedObject;
      if (isComputed) {
        computedObject = currentObject;
      }
      try {
        renderWith(objectRenderer, object, currentObject, transform, opacity);
      } finally {
        computedObject = outerObject;
      }
    }

    function renderWith(
      objectRenderer: PowerPointObjectRenderer<SlideObject>,
      object: SlideObject,
      currentObject: SlideObject,
      transform: ObjectTransform,
      opacity: number,
    ) {
      const { transform: ownTransform } = getObjectPlace(
        currentObject,
        { ctx: context, getCurrentObject, getTransform, imageById, slideSize: presentation.size },
        object,
      );
      // One shrunk to nothing isn't shown, though text with a size of 0 would get PowerPoint's own
      if (isFlat(ownTransform)) {
        return;
      }
      const innerTransform = getInnerTransform(ownTransform, transform);
      if (innerTransform === null) {
        renderAsImage(object, transform, opacity);
        return;
      }

      objectRenderer({
        ctx: context,
        getCurrentObject,
        getTransform,
        imageById,
        imagePathById,
        object: currentObject,
        originalObject: object,
        opacity,
        pixelsPerInch,
        powerpoint,
        // Drawing the object itself scales it already
        renderAsImage: (other, otherTransform, otherOpacity) =>
          renderAsImage(
            other,
            other === object || other === currentObject ? transform : otherTransform,
            otherOpacity,
          ),
        renderObject,
        slide: pptxSlide,
        slideSize: presentation.size,
        transform: innerTransform,
      });
    }

    // Render all objects in the slide.
    for (const object of slide.objects) {
      renderObject(object, DEFAULT_OBJECT_TRANSFORM, 1.0);
    }
  }
}
