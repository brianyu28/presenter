import { BrowserCanvasRenderer } from "../../renderer/browser-canvas/BrowserCanvasRenderer";
import { createCanvasElement } from "../../renderer/browser-canvas/utils/createCanvasElement";
import { ImageLoader } from "../../renderer/browser-canvas/utils/ImageLoader";
import { Presentation } from "../../types/Presentation";
import { isRawSvg } from "../../utils/image/isRawSvg";
import { isUrl } from "../../utils/image/isUrl";
import { getImageUrlById } from "../../utils/presentation/getImageUrlById";
import { prepareObjects } from "../../utils/presentation/prepareObjects";
import { warnAboutPresentation } from "../../utils/presentation/warnAboutPresentation";
import {
  getImageExportCount,
  getImageExportFrames,
  getImageFilename,
  ImageExportFrame,
} from "../utils/getImageExportFrames";
import {
  BrowserImageFormat,
  BrowserImageRendererImage,
  BrowserImageRendererProps,
} from "./types/BrowserImageRendererProps";

export class BrowserImageRenderer {
  props: BrowserImageRendererProps;

  constructor(props: Partial<BrowserImageRendererProps>) {
    const { imageFormat = "png", ...rest } = props;
    // Counting the images takes a moment, so it's only done if they're named
    let imageCount: number | undefined;
    this.props = {
      presentation: Presentation(),
      imageFormat,
      imageQuality: undefined,
      animationHoldFrames: 1,
      framesPerSecond: 30,
      isAnimatedExport: false,
      getFilenameForImage: (imageIndex: number) =>
        getImageFilename(imageIndex, imageFormat, (imageCount ??= getImageExportCount(this.props))),
      logFrequency: 0,
      objectRenderers: {},
      onRenderImage: () => undefined,
      renderScale: 1,
      resolution: 1,
      resourcePathPrefix: "",
      selection: null,
      waitForFonts: true,
      ...rest,
    };
  }

  async render(startImageIndex: number = 0): Promise<void> {
    assertBrowserEnvironment();

    const { presentation } = this.props;
    warnAboutPresentation(presentation);
    await prepareObjects(presentation);

    const images = new ImageLoader(
      prefixImagePaths(getImageUrlById(presentation), this.props.resourcePathPrefix),
    );
    await images.loadAll();

    if (this.props.waitForFonts) {
      await document.fonts.ready;
    }

    const canvas = createCanvasElement(presentation.size);
    const renderer = new BrowserCanvasRenderer({
      presentation,
      objectRenderers: this.props.objectRenderers,
      scale: this.props.renderScale,
      element: document.createElement("div"),
    });
    renderer.state = {
      ...renderer.state,
      imageById: images.imageById,
    };

    // The most recent image, which a repeated frame uses again
    let previousBlob: Blob | null = null;
    for (const frame of getImageExportFrames(this.props)) {
      if (frame.imageIndex < startImageIndex) {
        continue;
      }

      previousBlob = await this.renderFrame(
        renderer,
        canvas,
        frame,
        frame.repeatOf !== null && frame.repeatOf >= startImageIndex ? previousBlob : null,
      );
    }
  }

  private async renderFrame(
    renderer: BrowserCanvasRenderer,
    canvas: HTMLCanvasElement,
    frame: ImageExportFrame,
    repeatedBlob: Blob | null,
  ): Promise<Blob> {
    const { getFilenameForImage, imageFormat, imageQuality, logFrequency, onRenderImage } =
      this.props;

    let blob = repeatedBlob;
    if (blob === null) {
      renderer.renderCanvas(
        canvas,
        frame.slideIndex,
        frame.buildIndex,
        frame.buildTime,
        this.props.renderScale,
        this.props.resolution,
      );
      blob = await canvasToBlob(canvas, getImageMimeType(imageFormat), imageQuality);
    }

    const filename = getFilenameForImage(frame.imageIndex);
    const image: BrowserImageRendererImage = {
      ...frame,
      repeatOf: repeatedBlob === null ? null : frame.repeatOf,
      blob,
      filename,
    };

    await onRenderImage(image);
    if (logFrequency > 0 && frame.imageIndex % logFrequency === 0) {
      console.log(`Rendered image ${frame.imageIndex}: ${filename}`);
    }
    return blob;
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  imageType: string,
  quality: number | undefined,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) {
          reject(new Error("Unable to encode browser image export frame."));
          return;
        }
        resolve(blob);
      },
      imageType,
      quality,
    );
  });
}

function getImageMimeType(imageFormat: BrowserImageFormat): string {
  switch (imageFormat) {
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "png":
      return "image/png";
  }
}

function prefixImagePaths(
  imagePathById: Record<string, string>,
  resourcePathPrefix: string,
): Record<string, string> {
  if (resourcePathPrefix === "") {
    return imagePathById;
  }

  const prefixedImagePathById: Record<string, string> = {};
  for (const [id, imagePath] of Object.entries(imagePathById)) {
    prefixedImagePathById[id] = shouldPrefixImagePath(imagePath)
      ? joinUrlPath(resourcePathPrefix, imagePath)
      : imagePath;
  }
  return prefixedImagePathById;
}

function shouldPrefixImagePath(imagePath: string): boolean {
  return !isRawSvg(imagePath) && !isUrl(imagePath) && !imagePath.startsWith("/");
}

function joinUrlPath(prefix: string, imagePath: string): string {
  return `${prefix.replace(/\/$/, "")}/${imagePath.replace(/^\//, "")}`;
}

function assertBrowserEnvironment(): void {
  if (typeof document === "undefined") {
    throw new Error("BrowserImageRenderer must run in a browser environment.");
  }
}
