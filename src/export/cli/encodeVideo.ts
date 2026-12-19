import { ChildProcess, execFile } from "child_process";
import { rename, rm } from "fs/promises";
import { promisify } from "util";

import { removeOnQuit, spawnHelper } from "./stopping";

export interface VideoEncoderOptions {
  readonly ffmpegPath: string;
  readonly output: string;
  readonly framesPerSecond: number;
  readonly width: number;
  readonly height: number;
  /** Audio to include, starting this many milliseconds into the file */
  readonly audio: { readonly path: string; readonly start: number } | null;
  /** In milliseconds, so that the audio ends with the video */
  readonly duration: number;
}

export interface VideoEncoder {
  /** Adds a PNG image as the next frame. */
  readonly write: (image: Buffer) => Promise<void>;
  /** Waits for the video to be saved. */
  readonly finish: () => Promise<void>;
  /**
   * Saves the video with only the frames that have been written, and the audio cut to match, or
   * saves nothing if there aren't any.
   */
  readonly stop: (frameCount: number) => Promise<void>;
  /** Stops without saving anything, after an error. */
  readonly cancel: () => Promise<void>;
}

/** Returns the path to ffmpeg, or null if it isn't installed. */
export async function findFfmpeg(): Promise<string | null> {
  const ffmpegPath = process.env["FFMPEG_PATH"] || "ffmpeg";
  try {
    await promisify(execFile)(ffmpegPath, ["-version"]);
    return ffmpegPath;
  } catch {
    return null;
  }
}

/** Returns the exact rate that video uses for rates like 29.97, which is 30000/1001. */
export function snapFrameRate(framesPerSecond: number): number {
  const ntsc = getNtscRate(framesPerSecond);
  return ntsc === null ? framesPerSecond : ntsc / 1001;
}

/**
 * Starts ffmpeg, which turns images into a video as they're written to it. The video is saved under
 * a temporary name until it's finished, so that a failed export doesn't replace an earlier video.
 */
export async function startVideoEncoder({
  ffmpegPath,
  output,
  framesPerSecond,
  width,
  height,
  audio,
  duration,
}: VideoEncoderOptions): Promise<VideoEncoder> {
  const partialOutput = getTemporaryPath(output, "partial");
  const trimmedOutput = getTemporaryPath(output, "stopping");
  const stopRemovingOnQuit = [removeOnQuit(partialOutput), removeOnQuit(trimmedOutput)];
  const removeTemporaryFiles = async () => {
    await rm(partialOutput, { force: true });
    await rm(trimmedOutput, { force: true });
    stopRemovingOnQuit.forEach((stopRemoving) => stopRemoving());
  };

  const ntsc = getNtscRate(framesPerSecond);
  const frameRate = ntsc === null ? String(framesPerSecond) : `${ntsc}/1001`;
  // Video is encoded in blocks of 2 pixels, so a row or column is cut off of odd sizes
  const evenWidth = width - (width % 2);
  const evenHeight = height - (height % 2);
  // Colours are converted for video with the standard that players assume for HD, and labeled
  // with it, since ffmpeg otherwise uses an older one that players like Chrome don't expect
  const filters = [
    ...(evenWidth === width && evenHeight === height
      ? []
      : [`crop=${evenWidth}:${evenHeight}:0:0`]),
    "scale=out_color_matrix=bt709",
  ];
  const ffmpeg = startFfmpeg(ffmpegPath, [
    "-f",
    "image2pipe",
    "-c:v",
    "png",
    "-framerate",
    frameRate,
    "-i",
    "-",
    ...(audio === null ? [] : ["-ss", formatSeconds(audio.start), "-i", audio.path]),
    "-map",
    "0:v",
    ...(audio === null ? [] : ["-map", "1:a?", "-c:a", "aac", "-b:a", "320k"]),
    "-vf",
    filters.join(","),
    ...(await getVideoCodecArgs(ffmpegPath, evenWidth * evenHeight * framesPerSecond)),
    "-pix_fmt",
    "yuv420p",
    "-colorspace",
    "bt709",
    "-r",
    frameRate,
    "-t",
    formatSeconds(duration),
    "-movflags",
    "+faststart",
    partialOutput,
  ]);
  const { stdin } = ffmpeg.process;
  if (stdin === null) {
    throw new Error("Could not connect to ffmpeg.");
  }
  // If ffmpeg stops early, writing fails, and its own explanation is reported once it exits
  stdin.on("error", () => {});

  // ffmpeg only stops for a signal once it's done reading what it's in the middle of, so its input
  // is closed first, or it would wait for the next image forever
  const killEncoding = async () => {
    stdin.destroy();
    ffmpeg.process.kill();
    await ffmpeg.hasExited.catch(() => {});
  };

  // Errors are reported when the video finishes, or when writing to it
  const finishEncoding = async () => {
    stdin.end();
    try {
      await ffmpeg.hasExited;
    } catch (error) {
      await removeTemporaryFiles();
      throw error;
    }
  };

  return {
    write: async (image) => {
      if (ffmpeg.process.exitCode !== null) {
        await ffmpeg.hasExited;
      }
      if (!stdin.write(image)) {
        await Promise.race([
          new Promise((resolve) => stdin.once("drain", resolve)),
          ffmpeg.hasExited,
        ]);
      }
    },
    finish: async () => {
      await finishEncoding();
      await rename(partialOutput, output);
      await removeTemporaryFiles();
    },
    stop: async (frameCount) => {
      if (frameCount === 0) {
        await killEncoding();
        await removeTemporaryFiles();
        return;
      }
      // The audio goes on to the end that was planned, so it's cut short afterward. Copying it
      // doesn't encode it again.
      await finishEncoding();
      try {
        await startFfmpeg(ffmpegPath, [
          "-i",
          partialOutput,
          "-map",
          "0",
          "-c",
          "copy",
          "-t",
          formatSeconds((frameCount * 1000) / framesPerSecond),
          "-movflags",
          "+faststart",
          trimmedOutput,
        ]).hasExited;
        await rename(trimmedOutput, output);
      } finally {
        await removeTemporaryFiles();
      }
    },
    cancel: async () => {
      await killEncoding();
      await removeTemporaryFiles();
    },
  };
}

/** Starts ffmpeg, which reports what went wrong if it fails. */
function startFfmpeg(
  ffmpegPath: string,
  args: string[],
): { process: ChildProcess; hasExited: Promise<void> } {
  const ffmpeg = spawnHelper(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    stdio: ["pipe", "ignore", "pipe"],
  });
  let errorOutput = "";
  ffmpeg.stderr?.on("data", (data: Buffer) => {
    errorOutput = (errorOutput + data.toString()).slice(-4000);
  });
  const hasExited = new Promise<void>((resolve, reject) => {
    ffmpeg.on("error", (cause) => reject(new Error(`Could not start ${ffmpegPath}.`, { cause })));
    ffmpeg.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`ffmpeg could not save the video:\n${errorOutput.trim()}`)),
    );
  });
  // Errors are handled once the promise is awaited, which may be after it's rejected
  hasExited.catch(() => {});
  return { process: ffmpeg, hasExited };
}

/** Uses the hardware encoder on Macs, and x264 elsewhere. */
async function getVideoCodecArgs(ffmpegPath: string, pixelsPerSecond: number): Promise<string[]> {
  const { stdout } = await promisify(execFile)(ffmpegPath, ["-hide_banner", "-encoders"]);
  if (/\bhevc_videotoolbox\b/.test(stdout)) {
    // About 60 Mbps for 4K at 30 frames per second, in line with YouTube's recommended upload rate
    const kilobits = Math.max(Math.round((pixelsPerSecond * 0.25) / 1000), 100);
    return ["-c:v", "hevc_videotoolbox", "-b:v", `${kilobits}k`, "-tag:v", "hvc1"];
  }
  if (/\blibx264\b/.test(stdout)) {
    return ["-c:v", "libx264", "-crf", "16", "-preset", "medium"];
  }
  return [];
}

/**
 * Returns the numerator of the rate that video uses for rates like 29.97, which is 30000/1001, or
 * null for other rates.
 */
function getNtscRate(framesPerSecond: number): number | null {
  const ntsc = Math.round(framesPerSecond * 1.001) * 1000;
  return !Number.isInteger(framesPerSecond) && Math.abs(ntsc / 1001 - framesPerSecond) < 0.01
    ? ntsc
    : null;
}

/** Returns a path next to a file, like `Video.partial.mp4` for `Video.mp4`. */
function getTemporaryPath(filename: string, label: string): string {
  const extension = filename.match(/\.[^./\\]*$/)?.[0] ?? "";
  return `${filename.slice(0, filename.length - extension.length)}.${label}${extension}`;
}

function formatSeconds(milliseconds: number): string {
  return (Math.max(0, milliseconds) / 1000).toFixed(3);
}
