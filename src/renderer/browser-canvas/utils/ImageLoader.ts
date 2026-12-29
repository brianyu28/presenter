import { runInTurns } from "../../../utils/core/runInTurns";
import { waitAtMost } from "../../../utils/core/waitAtMost";
import { isRawSvg } from "../../../utils/image/isRawSvg";
import { removeXmlDeclaration } from "../../../utils/image/removeXmlDeclaration";
import { copyVideoFrame } from "../../../utils/objects/video/copyVideoFrame";
import { getFrameId, parseVideoFrame, VideoFrame } from "../../../utils/objects/video/videoStills";
import { ImageType, UnifiedImage } from "../types/UnifiedImage";

/** How many images to load at once in the background, as many as browsers do from an older server. */
const MAX_BACKGROUND_LOADS = 6;
/** How long a frame of a video can hold up others, since some browsers never load one, in milliseconds. */
const FRAME_LOAD_TIMEOUT = 3_000;
/**
 * Widest that a frame is kept, in pixels, apart from a video's first one, which it can be drawn at
 * full size from. The rest are only for previews, and a presentation can have a lot of them.
 */
const MAX_STILL_WIDTH = 960;

/** Loads a presentation's images, skipping any that fail to load. */
export class ImageLoader {
  /** The images that have loaded so far. More are added as they load. */
  readonly imageById: Record<string, UnifiedImage> = {};

  private readonly loads = new Map<string, Promise<unknown>>();

  constructor(
    private readonly urlById: Readonly<Record<string, string>>,
    /** Called whenever an image finishes loading. */
    private readonly onLoad: () => void = () => undefined,
  ) {}

  /** Loads images all at once, by default every one. */
  async loadAll(ids: readonly string[] = Object.keys(this.urlById)): Promise<void> {
    await Promise.all(ids.map((id) => this.load(id)));
  }

  /** Loads images a few at a time, so that the ones that come first are ready first. */
  async loadInOrder(ids: readonly string[], signal: AbortSignal): Promise<void> {
    await runInTurns(ids, MAX_BACKGROUND_LOADS, async (id) => {
      if (!signal.aborted) {
        await this.load(id);
      }
    });
  }

  /**
   * Loads an image right away, unless it's already loading or loaded. One that failed is tried
   * again. `path` is where to find it if it isn't one of the presentation's images.
   */
  load(id: string, path: string | null = null): Promise<unknown> {
    const url = this.urlById[id] ?? path;
    let load = this.loads.get(id);
    if (load === undefined && url !== null) {
      const loading = this.startLoading(id, url);
      load = parseVideoFrame(url) === null ? loading : waitAtMost(loading, FRAME_LOAD_TIMEOUT);
      this.loads.set(id, load);
    }
    return load ?? Promise.resolve();
  }

  /**
   * Uses a video that's loaded to be played for its first frame, if that hasn't loaded by itself.
   * Some browsers don't load any of a video until it plays.
   */
  addFirstFrame(src: string, video: HTMLVideoElement): void {
    const id = getFrameId({ src, time: 0 });
    if (this.imageById[id] === undefined && video.videoWidth > 0) {
      this.imageById[id] = { type: ImageType.Browser, image: copyVideoFrame(video) };
      this.onLoad();
    }
  }

  private async startLoading(id: string, url: string): Promise<void> {
    try {
      const frame = parseVideoFrame(url);
      const image = await (frame === null ? loadImage(url) : loadVideoFrame(frame));
      this.imageById[id] = { type: ImageType.Browser, image };
    } catch {
      console.error("Error loading image:", getImageLabel(id));
      this.loads.delete(id);
      return;
    }
    this.onLoad();
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();

    // Raw SVGs need to be converted to a URL
    let objectUrl: string | null = null;
    if (isRawSvg(src)) {
      const svgBlob = new Blob([removeXmlDeclaration(src)], {
        type: "image/svg+xml;charset=utf-8",
      });
      objectUrl = URL.createObjectURL(svgBlob);
    }

    const releaseObjectUrl = () => {
      if (objectUrl !== null) {
        URL.revokeObjectURL(objectUrl);
      }
    };

    img.onload = () => {
      releaseObjectUrl();
      resolve(img);
    };
    img.onerror = (error) => {
      releaseObjectUrl();
      reject(error);
    };
    img.src = objectUrl ?? src;
  });
}

/** Loads a frame of a video, or the last one for a time that's past the end. */
function loadVideoFrame({ src, time }: VideoFrame): Promise<HTMLCanvasElement> {
  const video = document.createElement("video");
  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    const drawFrame = () => {
      // A browser can play the sound of a video whose picture it can't show
      if (video.videoWidth === 0) {
        reject(new Error("The video has no picture"));
        return;
      }
      resolve(copyVideoFrame(video, time === 0 ? undefined : MAX_STILL_WIDTH));
    };
    video.onloadeddata = () => {
      if (time === 0) {
        drawFrame();
      } else {
        video.onseeked = drawFrame;
        video.currentTime = Math.min(time / 1000, video.duration);
      }
    };
    video.onerror = reject;
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = src;
  }).finally(() => {
    video.onerror = null;
    video.removeAttribute("src");
    video.load();
  });
}

/** SVG images use their full source as an ID, which is too long to be useful in a message. */
export function getImageLabel(id: string): string {
  return id.length > 100 ? `${id.slice(0, 100)}...` : id;
}
