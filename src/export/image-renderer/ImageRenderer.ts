import { mkdir } from "fs/promises";
import path from "path";

import { DEFAULT_OBJECT_RENDERERS } from "../../renderer/browser-canvas/utils/defaultObjectRenderers";
import { drawSlide } from "../../renderer/browser-canvas/utils/drawSlide";
import { Presentation } from "../../types/Presentation";
import { warnAboutPresentation } from "../../utils/presentation/warnAboutPresentation";
import { createCanvasElement } from "../utils/createCanvasElement";
import { createPath2D } from "../utils/createPath2D";
import { loadSkiaCanvas } from "../utils/exportPackages";
import { getImageExportFrames } from "../utils/getImageExportFrames";
import { getUnifiedContext } from "../utils/getUnifiedContext";
import { loadPresentationImages } from "../utils/loadPresentationImages";
import { ImageRendererProps } from "./types/ImageRendererProps";
import { IMAGE_RENDERER_DEFAULT_STATE, ImageRendererState } from "./types/ImageRendererState";

export class ImageRenderer {
  props: ImageRendererProps;
  state: ImageRendererState;

  constructor(props: Partial<ImageRendererProps>) {
    const { objectRenderers, imageFormat = "png", ...rest } = props;
    this.props = {
      presentation: Presentation(),
      imageFormat,
      animationHoldFrames: 1,
      concurrency: 4,
      framesPerSecond: 30,
      isAnimatedExport: false,
      getFilenameForImage: (imageIndex: number) =>
        `${imageIndex.toString().padStart(4, "0")}.${imageFormat}`,
      logFrequency: 0,
      objectRenderers: {
        ...DEFAULT_OBJECT_RENDERERS,
        ...objectRenderers,
      },
      resourcePathPrefix: "",
      ...rest,
    };
    this.state = { ...IMAGE_RENDERER_DEFAULT_STATE };
  }

  async save(directoryName: string, startImageIndex: number = 0): Promise<void> {
    await loadSkiaCanvas();
    const { presentation, resourcePathPrefix } = this.props;
    warnAboutPresentation(presentation);

    const concurrency = Math.max(1, Math.floor(this.props.concurrency));
    this.state = {
      ...IMAGE_RENDERER_DEFAULT_STATE,
      imageById: await loadPresentationImages(presentation, resourcePathPrefix),
      directoryName,
      startImageIndex,
    };

    // Each worker takes the next frame once it finishes one. An error ends the shared generator,
    // which stops every worker.
    const frames = getImageExportFrames(this.props);
    const renderFrames = async () => {
      for (const { slideIndex, buildIndex, buildTime, imageIndex } of frames) {
        await this.renderImage(slideIndex, buildIndex, buildTime, imageIndex);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, renderFrames));
  }

  async renderImage(
    slideIndex: number,
    buildIndex: number,
    buildTime: number | null = null,
    targetImageIndex: number | null = null,
  ): Promise<void> {
    const { getFilenameForImage, imageFormat, logFrequency, objectRenderers, presentation } =
      this.props;
    const { directoryName, imageById, startImageIndex } = this.state;

    const imageIndex = targetImageIndex ?? this.state.imageIndex;
    this.state.imageIndex = imageIndex + 1;

    const slide = presentation.slides[slideIndex];
    if (slide === undefined || imageIndex < startImageIndex) {
      return;
    }

    await loadSkiaCanvas();
    const canvas = createCanvasElement(presentation.size);
    drawSlide({
      ctx: getUnifiedContext(canvas.getContext("2d")),
      presentation,
      slide,
      buildIndex,
      buildTime,
      createPath2D,
      imageById,
      objectRenderers,
    });

    const filename = path.join(directoryName, getFilenameForImage(imageIndex));
    await mkdir(path.dirname(filename), { recursive: true });
    await canvas.toFile(filename, { format: imageFormat });
    if (logFrequency > 0 && imageIndex % logFrequency === 0) {
      console.log(`Rendered image ${imageIndex}: ${filename}`);
    }
  }
}
