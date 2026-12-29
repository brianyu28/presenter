import { execFile } from "child_process";
import { promisify } from "util";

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
