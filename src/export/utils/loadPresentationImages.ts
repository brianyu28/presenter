import { ImageType, UnifiedImage } from "../../renderer/browser-canvas/types/UnifiedImage";
import { Presentation } from "../../types/Presentation";
import { runInTurns } from "../../utils/core/runInTurns";
import { warnOnce } from "../../utils/core/warnOnce";
import { isRawSvg } from "../../utils/image/isRawSvg";
import { removeXmlDeclaration } from "../../utils/image/removeXmlDeclaration";
import { parseVideoFrame } from "../../utils/objects/video/videoStills";
import { getImageUrlById } from "../../utils/presentation/getImageUrlById";
import { getSkiaCanvas } from "./exportPackages";
import { findFfmpeg } from "./findFfmpeg";
import { getImagePath } from "./getImagePath";
import { loadVideoFrame } from "./loadVideoFrame";

/** How many frames of videos to load at once, since each one takes a lot of memory. */
const MAX_FRAME_LOADS = 4;

/**
 * Loads all of a presentation's images, from raw SVGs, files, or URLs. `onError` is called with any
 * that can't be loaded, which otherwise throw an error.
 */
export async function loadPresentationImages(
  presentation: Presentation,
  resourcePathPrefix: string,
  onError: (error: Error) => void = (error) => {
    throw error;
  },
): Promise<Record<string, UnifiedImage>> {
  const imageById: Record<string, UnifiedImage> = {};
  const load = async (id: string, loadImage: () => Promise<HTMLImageElement>) => {
    try {
      imageById[id] = { type: ImageType.Node, image: await loadImage() };
    } catch (error) {
      onError(error as Error);
    }
  };

  const sources = Object.entries(getImageUrlById(presentation));
  const frames = sources.flatMap(([id, source]) => {
    const frame = parseVideoFrame(source);
    return frame === null ? [] : [{ id, frame }];
  });
  await Promise.all(
    sources
      .filter(([, source]) => parseVideoFrame(source) === null)
      .map(([id, source]) => load(id, () => loadImageFromSource(source, resourcePathPrefix))),
  );
  if (frames.length === 0) {
    return imageById;
  }

  const ffmpegPath = await findFfmpeg();
  if (ffmpegPath === null) {
    warnOnce(
      "To show frames of videos in exports, install ffmpeg: https://ffmpeg.org. Without it, " +
        "only a video's `poster` is shown.",
    );
    return imageById;
  }
  await runInTurns(frames, MAX_FRAME_LOADS, ({ id, frame }) =>
    load(id, async () =>
      loadImageFromBuffer(await loadVideoFrame(frame, resourcePathPrefix, ffmpegPath)),
    ),
  );
  return imageById;
}

async function loadImageFromBuffer(buffer: Buffer): Promise<HTMLImageElement> {
  return (await getSkiaCanvas().loadImage(buffer)) as unknown as HTMLImageElement;
}

async function loadImageFromSource(
  source: string,
  resourcePathPrefix: string,
): Promise<HTMLImageElement> {
  if (isRawSvg(source)) {
    return loadImageFromBuffer(Buffer.from(removeXmlDeclaration(source)));
  }

  const imagePath = getImagePath(source, resourcePathPrefix);
  try {
    // skia-canvas only supports some data URLs, but fetch supports all of them
    if (imagePath.startsWith("data:")) {
      return await loadImageFromBuffer(Buffer.from(await (await fetch(imagePath)).arrayBuffer()));
    }
    return (await getSkiaCanvas().loadImage(imagePath)) as unknown as HTMLImageElement;
  } catch (cause) {
    throw new Error(`Could not load image: ${imagePath.slice(0, 200)}`, { cause });
  }
}
