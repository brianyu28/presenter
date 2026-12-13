import { waitAtMost } from "../../../utils/core/waitAtMost";
import { ImageType, UnifiedImage } from "../types/UnifiedImage";

interface Options {
  /** Longest time to wait for images, in milliseconds. Waits for every image by default. */
  readonly timeout?: number;

  /** Called whenever an image finishes loading after the timeout. */
  readonly onLateImage?: () => void;
}

/**
 * Loads images, skipping any that fail to load. Images that load after the timeout are added to
 * the returned record once they're ready.
 */
export async function loadPresentationImages(
  imagePathById: Record<string, string>,
  { timeout, onLateImage }: Options = {},
): Promise<Record<string, UnifiedImage>> {
  const imageById: Record<string, UnifiedImage> = {};
  const pendingIds = new Set(Object.keys(imagePathById));
  let didTimeOut = false;

  const loadImages = Promise.all(
    Object.entries(imagePathById).map(async ([id, path]) => {
      try {
        imageById[id] = { type: ImageType.Browser, image: await loadImage(path) };
        if (didTimeOut) {
          onLateImage?.();
        }
      } catch {
        console.error("Error loading image:", getImageLabel(id));
      } finally {
        pendingIds.delete(id);
      }
    }),
  );

  if (timeout === undefined) {
    await loadImages;
  } else if (!(await waitAtMost(loadImages, timeout))) {
    didTimeOut = true;
    console.warn("Starting before images have loaded:", Array.from(pendingIds, getImageLabel));
  }

  return imageById;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();

    // Raw SVGs need to be converted to a URL
    let objectUrl: string | null = null;
    if (isRawSvg(src)) {
      // Remove XML header tag, can cause parsing to fail and isn't necessary for SVG rendering
      const sanitized = src.replace(/<\?xml[^?]*\?>\s*/g, "");
      const svgBlob = new Blob([sanitized], { type: "image/svg+xml;charset=utf-8" });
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

function isRawSvg(src: string): boolean {
  return src.includes("</svg>");
}

/** SVG images use their full source as an ID, which is too long to be useful in a message. */
function getImageLabel(id: string): string {
  return id.length > 100 ? `${id.slice(0, 100)}...` : id;
}
