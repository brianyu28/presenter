import { execFile } from "child_process";
import { promisify } from "util";

import { VideoFrame } from "../../utils/objects/video/videoStills";
import { getImagePath } from "./getImagePath";

/** Largest image of a frame, in bytes, which is more than one from an 8K video takes. */
const MAX_FRAME_SIZE = 256 * 1024 * 1024;

/** How far before the end of a file to look for its last frame, since its sound can be longer. */
const END_SECONDS = 30;

/** Returns a frame of a video as a PNG image, or the last one for a time that's past the end. */
export async function loadVideoFrame(
  { src, time }: VideoFrame,
  resourcePathPrefix: string,
  ffmpegPath: string,
): Promise<Buffer> {
  const input = getImagePath(src, resourcePathPrefix);
  const readFrame = async (start: string[], filter: string[] = []) => {
    const { stdout } = await promisify(execFile)(
      ffmpegPath,
      [
        ...["-hide_banner", "-loglevel", "error", ...start, "-i", input, ...filter],
        ...["-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"],
      ],
      { encoding: "buffer", maxBuffer: MAX_FRAME_SIZE },
    );
    return stdout;
  };
  try {
    const frame = await readFrame(["-ss", String(time / 1000)]);
    if (frame.length > 0) {
      return frame;
    }
    // Holds the last frame for longer than that, and then takes one from after everything else
    const [hold, start] = [END_SECONDS + 2, END_SECONDS + 1];
    const lastFrame = await readFrame(
      ["-sseof", `-${END_SECONDS}`],
      ["-vf", `tpad=stop_mode=clone:stop_duration=${hold},trim=start=${start}`],
    );
    if (lastFrame.length > 0) {
      return lastFrame;
    }
  } catch (cause) {
    throw new Error(`Could not load video: ${input.slice(0, 200)}`, { cause });
  }
  throw new Error(`Could not find a frame of the video: ${input.slice(0, 200)}`);
}
