import type { Video } from "../../../objects/Video";
import type { UnifiedImage } from "../../../renderer/browser-canvas/types/UnifiedImage";

/** A moment in a video, which can be loaded as an image. */
export interface VideoFrame {
  readonly src: string;
  /** In milliseconds */
  readonly time: number;
}

/**
 * Returns the ID of the image that a video has before it plays, which sets its proportions: its
 * poster, or its first frame.
 */
export function getVideoCover({ poster, src }: Video): string | null {
  return poster || (src ? getFrameId({ src, time: 0 }) : null);
}

/**
 * Returns the ID of the image that a video has in pictures of its slide, where it can't play. Only
 * the ones that builds end with are loaded.
 */
export function getVideoStill(video: Video): string | null {
  const { src, time } = video;
  return src && time !== null && time > 0
    ? getFrameId({ src, time: Math.round(time) })
    : getVideoCover(video);
}

/** Returns the loaded image that's closest to how a video is now, from that moment or before it. */
export function findVideoStill(
  video: Video,
  imageById: Readonly<Record<string, UnifiedImage>>,
): UnifiedImage | undefined {
  const still = imageById[getVideoStill(video) ?? ""];
  if (still !== undefined || video.time === null) {
    return still;
  }
  let latest = { image: imageById[getVideoCover(video) ?? ""], time: 0 };
  for (const [id, image] of Object.entries(imageById)) {
    const frame = parseVideoFrame(id);
    if (frame?.src === video.src && frame.time <= video.time && frame.time > latest.time) {
      latest = { image, time: frame.time };
    }
  }
  return latest.image;
}

/** Returns which frame an image's ID or URL is for, or `null` if it's for an ordinary image. */
export function parseVideoFrame(id: string): VideoFrame | null {
  const [, src, time] = /^([^]+)#frame=(\d+)$/.exec(id) ?? [];
  return src === undefined ? null : { src, time: Number(time) };
}

/** Returns the ID that a frame of a video is loaded with. */
export function getFrameId({ src, time }: VideoFrame): string {
  return `${src}#frame=${time}`;
}
