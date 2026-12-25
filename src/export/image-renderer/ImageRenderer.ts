import { constants } from "fs";
import { copyFile, mkdir, writeFile } from "fs/promises";
import path from "path";

import { DEFAULT_OBJECT_RENDERERS } from "../../renderer/browser-canvas/utils/defaultObjectRenderers";
import { drawSlide } from "../../renderer/browser-canvas/utils/drawSlide";
import { Presentation } from "../../types/Presentation";
import { Size } from "../../types/Size";
import { prepareObjects } from "../../utils/presentation/prepareObjects";
import { warnAboutPresentation } from "../../utils/presentation/warnAboutPresentation";
import { createCanvasElement } from "../utils/createCanvasElement";
import { createPath2D } from "../utils/createPath2D";
import { loadSkiaCanvas } from "../utils/exportPackages";
import {
  getImageExportCount,
  getImageExportFrames,
  getImageFilename,
  ImageExportFrame,
} from "../utils/getImageExportFrames";
import { getUnifiedContext } from "../utils/getUnifiedContext";
import { loadPresentationImages } from "../utils/loadPresentationImages";
import { removeLaterImages } from "../utils/removeLaterImages";
import { ImageRendererProps } from "./types/ImageRendererProps";
import { IMAGE_RENDERER_DEFAULT_STATE, ImageRendererState } from "./types/ImageRendererState";

export class ImageRenderer {
  props: ImageRendererProps;
  state: ImageRendererState;
  /** Whether images get the names that exports give them, rather than the caller's own */
  private readonly hasOwnFilenames: boolean;

  constructor(props: Partial<ImageRendererProps>) {
    const { objectRenderers, imageFormat = "png", ...rest } = props;
    // Counting the images takes a moment, so it's only done if they're named
    let imageCount: number | undefined;
    this.hasOwnFilenames = rest.getFilenameForImage !== undefined;
    this.props = {
      presentation: Presentation(),
      imageFormat,
      animationHoldFrames: 1,
      concurrency: 4,
      framesPerSecond: 30,
      isAnimatedExport: false,
      getFilenameForImage: (imageIndex: number) =>
        getImageFilename(imageIndex, imageFormat, (imageCount ??= getImageExportCount(this.props))),
      logFrequency: 0,
      objectRenderers: {
        ...DEFAULT_OBJECT_RENDERERS,
        ...objectRenderers,
      },
      resolution: 1,
      resourcePathPrefix: "",
      selection: null,
      ...rest,
    };
    this.state = { ...IMAGE_RENDERER_DEFAULT_STATE };
  }

  /**
   * Saves an image of each frame in a directory, starting with a frame's number if one is given.
   * When the whole presentation is saved, images that a longer one left there before are removed.
   */
  async save(directoryName: string, startImageIndex: number = 0): Promise<void> {
    const { getFilenameForImage, logFrequency, selection } = this.props;
    const getPath = (imageIndex: number) =>
      path.join(directoryName, getFilenameForImage(imageIndex));
    let imageCount = 0;

    await this.renderEach(async ({ imageIndex, repeatOf }, image) => {
      imageCount = imageIndex + 1;
      const filename = getPath(imageIndex);
      await mkdir(path.dirname(filename), { recursive: true });
      if (repeatOf === null) {
        await writeFile(filename, image);
      } else {
        // Copy-on-write file systems can copy without duplicating the image
        await copyFile(getPath(repeatOf), filename, constants.COPYFILE_FICLONE);
      }
      if (logFrequency > 0 && imageIndex % logFrequency === 0) {
        console.log(`Rendered image ${imageIndex}: ${filename}`);
      }
    }, startImageIndex);

    if (selection === null && imageCount > 0 && !this.hasOwnFilenames) {
      await removeLaterImages(directoryName, imageCount, getFilenameForImage);
    }
  }

  /**
   * Draws each frame and passes its image along, in order, instead of saving it. A few are drawn at
   * once, which is faster. A frame that looks the same as the one before it isn't drawn again: it's
   * passed along with the same image, and `repeatOf` says which frame it's a copy of.
   */
  async renderEach(
    onImage: (frame: ImageExportFrame, image: Buffer) => Promise<void>,
    startImageIndex: number = 0,
  ): Promise<void> {
    await loadSkiaCanvas();
    const { imageFormat, presentation, resourcePathPrefix } = this.props;
    warnAboutPresentation(presentation);
    await prepareObjects(presentation);
    this.state = {
      ...IMAGE_RENDERER_DEFAULT_STATE,
      imageById: await loadPresentationImages(presentation, resourcePathPrefix),
      startImageIndex,
    };

    const concurrency = Math.max(1, Math.floor(this.props.concurrency));
    const queue: { frame: ImageExportFrame; image: Promise<Buffer> }[] = [];
    const passAlongNext = async () => {
      const next = queue.shift();
      if (next !== undefined) {
        await onImage(next.frame, await next.image);
      }
    };

    let previous: Promise<Buffer> | null = null;
    for (const frame of getImageExportFrames(this.props)) {
      if (frame.imageIndex < startImageIndex) {
        continue;
      }
      const isRepeat = frame.repeatOf !== null && previous !== null;
      const image: Promise<Buffer> =
        isRepeat && previous !== null
          ? previous
          : this.drawImage(frame.slideIndex, frame.buildIndex, frame.buildTime).toBuffer(
              imageFormat,
            );
      // Errors are thrown once the image is passed along
      image.catch(() => {});
      queue.push({ frame: isRepeat ? frame : { ...frame, repeatOf: null }, image });
      previous = image;
      if (queue.length >= concurrency) {
        await passAlongNext();
      }
    }
    while (queue.length > 0) {
      await passAlongNext();
    }
  }

  private drawImage(slideIndex: number, buildIndex: number, buildTime: number | null) {
    const { objectRenderers, presentation, resolution } = this.props;
    const { size } = presentation;
    const canvas = createCanvasElement(
      Size({
        width: Math.round(size.width * resolution),
        height: Math.round(size.height * resolution),
      }),
    );
    drawSlide({
      ctx: getUnifiedContext(canvas.getContext("2d")),
      presentation,
      slideIndex,
      buildIndex,
      buildTime,
      createPath2D,
      imageById: this.state.imageById,
      objectRenderers,
      resolution,
    });
    return canvas;
  }

  async renderImage(
    slideIndex: number,
    buildIndex: number,
    buildTime: number | null = null,
    targetImageIndex: number | null = null,
  ): Promise<string | null> {
    const { getFilenameForImage, imageFormat, logFrequency, presentation } = this.props;
    const { directoryName, startImageIndex } = this.state;

    const imageIndex = targetImageIndex ?? this.state.imageIndex;
    this.state.imageIndex = imageIndex + 1;

    const slide = presentation.slides[slideIndex];
    if (slide === undefined || imageIndex < startImageIndex) {
      return null;
    }

    await loadSkiaCanvas();
    const canvas = this.drawImage(slideIndex, buildIndex, buildTime);

    const filename = path.join(directoryName, getFilenameForImage(imageIndex));
    await mkdir(path.dirname(filename), { recursive: true });
    await canvas.toFile(filename, { format: imageFormat });
    if (logFrequency > 0 && imageIndex % logFrequency === 0) {
      console.log(`Rendered image ${imageIndex}: ${filename}`);
    }
    return filename;
  }
}
