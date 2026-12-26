import { isRawSvg } from "../../../utils/image/isRawSvg";
import { removeXmlDeclaration } from "../../../utils/image/removeXmlDeclaration";
import { ImageType, UnifiedImage } from "../types/UnifiedImage";

/** How many images to load at once in the background, as many as browsers do from an older server. */
const MAX_BACKGROUND_LOADS = 6;

/** Loads a presentation's images, skipping any that fail to load. */
export class ImageLoader {
  /** The images that have loaded so far. More are added as they load. */
  readonly imageById: Record<string, UnifiedImage> = {};

  private readonly loads = new Map<string, Promise<void>>();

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
    const remaining = ids.values();
    const loadRemaining = async () => {
      for (const id of remaining) {
        if (signal.aborted) {
          return;
        }
        await this.load(id);
      }
    };
    await Promise.all(Array.from({ length: MAX_BACKGROUND_LOADS }, loadRemaining));
  }

  /**
   * Loads an image right away, unless it's already loading or loaded. One that failed is tried
   * again. `path` is where to find it if it isn't one of the presentation's images.
   */
  load(id: string, path: string | null = null): Promise<void> {
    const url = this.urlById[id] ?? path;
    let load = this.loads.get(id);
    if (load === undefined && url !== null) {
      load = this.startLoading(id, url);
      this.loads.set(id, load);
    }
    return load ?? Promise.resolve();
  }

  private async startLoading(id: string, url: string): Promise<void> {
    try {
      this.imageById[id] = { type: ImageType.Browser, image: await loadImage(url) };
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

/** SVG images use their full source as an ID, which is too long to be useful in a message. */
export function getImageLabel(id: string): string {
  return id.length > 100 ? `${id.slice(0, 100)}...` : id;
}
