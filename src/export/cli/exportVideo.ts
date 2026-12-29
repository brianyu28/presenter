import { existsSync } from "fs";
import { mkdir } from "fs/promises";
import path from "path";

import { findFfmpeg } from "../utils/findFfmpeg";
import { getFrameTime } from "../utils/getImageExportFrames";
import { getImagePath } from "../utils/getImagePath";
import { startVideoEncoder } from "./encodeVideo";
import { getClockText, getDisplayPath } from "./format";
import { Progress } from "./Progress";
import { FrameOptions, getFrameIndices, renderFrames } from "./renderFrames";
import { ExportStopped } from "./stopping";
import { Project } from "./types";

/** Saves a video of the presentation, with its soundtrack, using ffmpeg. */
export async function exportVideo(
  project: Project,
  browserPath: string | null,
  filename: string,
  options: FrameOptions,
): Promise<void> {
  const ffmpegPath = await findFfmpeg();
  if (ffmpegPath === null) {
    throw new Error(
      "Exporting a video requires ffmpeg (https://ffmpeg.org), which isn't installed. " +
        "Install it, or set FFMPEG_PATH to its location. Or export frames instead.",
    );
  }

  const { presentation } = project;
  const { framesPerSecond, resolution } = options;
  const frameIndices = getFrameIndices(presentation, options);
  const firstIndex = frameIndices[0] ?? 0;
  if (frameIndices.some((imageIndex, i) => imageIndex !== firstIndex + i)) {
    throw new Error("A video can only include slides that are next to each other.");
  }
  const startTime = getFrameTime(firstIndex, framesPerSecond);

  await mkdir(path.dirname(filename), { recursive: true });
  const encoder = await startVideoEncoder({
    ffmpegPath,
    output: filename,
    framesPerSecond,
    width: Math.round(presentation.size.width * resolution),
    height: Math.round(presentation.size.height * resolution),
    audio: getSoundtrackAudio(project, startTime),
    duration: getFrameTime(frameIndices.length, framesPerSecond),
  });

  const progress = new Progress("Video", frameIndices.length);
  let writtenCount = 0;
  try {
    await renderFrames(
      project,
      browserPath,
      { ...options, imageFormat: "png" },
      progress,
      async (_imageIndex, image) => {
        await encoder.write(image);
        writtenCount++;
      },
    );
    // ffmpeg still has the last frames to encode, and the audio to add
    progress.showStatus("Finishing the video…");
    await encoder.finish();
  } catch (error) {
    if (!(error instanceof ExportStopped)) {
      await encoder.cancel();
      throw error;
    }
    // The video is saved with what's done, which takes a moment for ffmpeg to finish
    progress.showStatus(
      writtenCount === 0 ? "Stopping…" : `Saving the first ${writtenCount} frames…`,
    );
    await encoder.stop(writtenCount);
    const endTime = getFrameTime(firstIndex + writtenCount, framesPerSecond);
    throw new ExportStopped(
      writtenCount === 0
        ? "Stopped before any frames were drawn, so no video was saved."
        : `Stopped after ${writtenCount} of ${frameIndices.length} frames. ` +
            `${getDisplayPath(filename)} has the video from ${getClockText(startTime)} to ` +
            `${getClockText(endTime)}${presentation.soundtrack === null ? "" : ", with its audio"}.`,
    );
  } finally {
    progress.finish();
  }
}

/** Returns the presentation's audio as a file, starting at a time in the video. */
function getSoundtrackAudio(
  { presentation, publicDirectory }: Project,
  videoTime: number,
): { path: string; start: number } | null {
  const { soundtrack } = presentation;
  if (soundtrack === null) {
    return null;
  }
  const start = soundtrack.start + videoTime;
  if (/^[a-z]+:\/\//i.test(soundtrack.src)) {
    // An imported file is a URL too, for where it is on disk
    return { path: getImagePath(soundtrack.src, publicDirectory), start };
  }
  const audioPath = path.join(publicDirectory, soundtrack.src.replace(/^\//, ""));
  if (!existsSync(audioPath)) {
    console.warn(`Could not find the soundtrack at ${audioPath}, so the video has no sound.`);
    return null;
  }
  return { path: audioPath, start };
}
