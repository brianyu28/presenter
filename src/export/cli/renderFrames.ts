import { Presentation } from "../../types/Presentation";
import { getPresentationTimeline, isTimedPresentation } from "../../utils/timeline/slideTiming";
import { ImageRenderer } from "../image-renderer/ImageRenderer";
import { getImageExportFrames, ImageExportSelection } from "../utils/getImageExportFrames";
import { getClockText, getCountText } from "./format";
import { getObjectRenderers } from "./objectRenderers";
import { Progress } from "./Progress";
import { renderInBrowser } from "./renderInBrowser";
import { stopPartway, throwIfStopped } from "./stopping";
import { Project } from "./types";

/** Which frames to draw, and how. */
export interface FrameOptions {
  readonly animationHoldFrames: number;
  readonly framesPerSecond: number;
  /** Image pixels per slide pixel */
  readonly resolution: number;
  readonly selection: ImageExportSelection | null;
}

/** Returns the numbers of the frames to export, in order, or explains why there aren't any. */
export function getFrameIndices(presentation: Presentation, options: FrameOptions): number[] {
  const { slideIndices = null, startTime = null, endTime = null } = options.selection ?? {};
  const slideCount = presentation.slides.length;
  const missingIndex = slideIndices?.find((slideIndex) => slideIndex >= slideCount);
  if (missingIndex !== undefined) {
    throw new Error(
      `This presentation has ${getCountText(slideCount, "slide")}, so --slides can't include ` +
        `${missingIndex + 1}.`,
    );
  }
  if (startTime !== null && endTime !== null && startTime >= endTime) {
    throw new Error("--from must be earlier than --to.");
  }

  const frames = getImageExportFrames({ ...options, presentation, isAnimatedExport: true });
  const frameIndices = Array.from(frames, ({ imageIndex }) => imageIndex);
  if (frameIndices.length > 0) {
    return frameIndices;
  }
  const { duration } = getPresentationTimeline(presentation);
  if (isTimedPresentation(presentation) && startTime !== null && startTime >= duration) {
    throw new Error(
      `--from must be earlier than the end of the video, at ${getClockText(duration)}.`,
    );
  }
  throw new Error("There aren't any frames to export in the slides or times that were chosen.");
}

/**
 * Draws each frame to export, in order, and passes its image along, while `progress` shows how many
 * are done. Frames are drawn in a browser if one is given, for 3D scenes, and otherwise in Node.js.
 * A frame that looks the same as the one before it isn't drawn again: it's passed along with the
 * same image, and `repeatOf` says which frame it's a copy of. The first Ctrl-C stops drawing frames,
 * and once the one being passed along is done, this throws an ExportStopped error.
 */
export async function renderFrames(
  project: Project,
  browserPath: string | null,
  options: FrameOptions & { readonly imageFormat: "png" | "jpeg" | "webp" | "svg" },
  progress: Progress,
  onFrame: (imageIndex: number, image: Buffer, repeatOf: number | null) => Promise<void>,
): Promise<void> {
  const passAlong = async (imageIndex: number, image: Buffer, repeatOf: number | null) => {
    throwIfStopped();
    await onFrame(imageIndex, image, repeatOf);
    progress.advance();
  };
  const showStopping = () =>
    progress.showStatus(
      "Stopping once the frames in progress are saved… (Ctrl-C again to quit now)",
    );
  const { animationHoldFrames, framesPerSecond, imageFormat, resolution, selection } = options;

  if (browserPath === null) {
    const { presentation, publicDirectory } = project;
    const renderer = new ImageRenderer({
      ...options,
      isAnimatedExport: true,
      objectRenderers: await getObjectRenderers(project, null),
      presentation,
      resourcePathPrefix: publicDirectory,
    });
    await stopPartway(showStopping, () =>
      renderer.renderEach((frame, image) => passAlong(frame.imageIndex, image, frame.repeatOf)),
    );
    return;
  }

  // Saving an image of each scene in every frame would use too much memory, so the entire frame is
  // drawn in the browser instead
  if (imageFormat === "svg") {
    throw new Error("Frames with 3D scenes can't be exported as SVGs.");
  }
  let previousImage: Buffer | null = null;
  await stopPartway(showStopping, () =>
    renderInBrowser(project, {
      browserPath,
      task: {
        type: "frames",
        animationHoldFrames,
        framesPerSecond,
        imageFormat,
        resolution,
        selection,
      },
      onImage: async (name, image) => {
        previousImage = image;
        await passAlong(Number(name), image, null);
      },
      onRepeat: async (name, source) => {
        if (previousImage === null) {
          throw new Error("Received a repeated frame before any others.");
        }
        await passAlong(Number(name), previousImage, Number(source));
      },
    }),
  );
}
