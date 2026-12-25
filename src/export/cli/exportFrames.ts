import { constants } from "fs";
import { copyFile, mkdir, writeFile } from "fs/promises";
import path from "path";

import { isTimedPresentation } from "../../utils/timeline/slideTiming";
import { getFrameTime, getImageExportCount, getImageFilename } from "../utils/getImageExportFrames";
import { removeLaterImages } from "../utils/removeLaterImages";
import { getClockText, getDisplayPath } from "./format";
import { Progress } from "./Progress";
import { FrameOptions, getFrameIndices, renderFrames } from "./renderFrames";
import { ExportStopped } from "./stopping";
import { Project } from "./types";

/**
 * Saves an image of every frame in a directory. Frames are named by their numbers in the whole
 * presentation, so that those from an export of only some of them can replace others. An export of
 * all of them removes the frames that a longer presentation left there before.
 */
export async function exportFrames(
  project: Project,
  browserPath: string | null,
  directory: string,
  options: FrameOptions & { readonly imageFormat: "png" | "jpeg" | "webp" | "svg" },
): Promise<void> {
  const { presentation } = project;
  const { framesPerSecond, imageFormat } = options;
  const frameIndices = getFrameIndices(presentation, options);
  const imageCount = getImageExportCount({ ...options, presentation, isAnimatedExport: true });
  const getPath = (imageIndex: number) =>
    path.join(directory, getImageFilename(imageIndex, imageFormat, imageCount));
  await mkdir(directory, { recursive: true });

  const progress = new Progress("Frames", frameIndices.length);
  let savedCount = 0;
  try {
    await renderFrames(
      project,
      browserPath,
      options,
      progress,
      async (imageIndex, image, repeatOf) => {
        if (repeatOf === null) {
          await writeFile(getPath(imageIndex), image);
        } else {
          // Copy-on-write file systems can copy without duplicating the image
          await copyFile(getPath(repeatOf), getPath(imageIndex), constants.COPYFILE_FICLONE);
        }
        savedCount++;
      },
    );
    if (options.selection === null) {
      await removeLaterImages(directory, imageCount, (imageIndex) =>
        getImageFilename(imageIndex, imageFormat, imageCount),
      );
    }
  } catch (error) {
    if (!(error instanceof ExportStopped)) {
      throw error;
    }
    // Frames are saved in order, so the rest start with the first one that isn't saved
    const savedText =
      `Stopped after saving ${savedCount} of ${frameIndices.length} frames to ` +
      `${getDisplayPath(directory)}.`;
    const nextIndex = frameIndices[savedCount];
    throw new ExportStopped(
      nextIndex === undefined || !isTimedPresentation(presentation)
        ? savedText
        : `${savedText} To export the rest, run the same command with ` +
            `--from ${getClockText(getFrameTime(nextIndex, framesPerSecond))}.`,
    );
  } finally {
    progress.finish();
  }
}
