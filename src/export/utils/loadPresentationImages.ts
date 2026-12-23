import { ImageType, UnifiedImage } from "../../renderer/browser-canvas/types/UnifiedImage";
import { Presentation } from "../../types/Presentation";
import { isRawSvg } from "../../utils/image/isRawSvg";
import { removeXmlDeclaration } from "../../utils/image/removeXmlDeclaration";
import { getImageUrlById } from "../../utils/presentation/getImageUrlById";
import { getSkiaCanvas } from "./exportPackages";
import { getImagePath } from "./getImagePath";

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
  const entries = await Promise.all(
    Object.entries(getImageUrlById(presentation)).map(async ([id, source]) => {
      try {
        const image = await loadImageFromSource(source, resourcePathPrefix);
        return [[id, { type: ImageType.Node, image }] as const];
      } catch (error) {
        onError(error as Error);
        return [];
      }
    }),
  );
  return Object.fromEntries(entries.flat());
}

async function loadImageFromSource(
  source: string,
  resourcePathPrefix: string,
): Promise<HTMLImageElement> {
  const { loadImage } = getSkiaCanvas();
  if (isRawSvg(source)) {
    const image = await loadImage(Buffer.from(removeXmlDeclaration(source)));
    return image as unknown as HTMLImageElement;
  }

  const imagePath = getImagePath(source, resourcePathPrefix);
  try {
    // skia-canvas only supports some data URLs, but fetch supports all of them
    const image = await loadImage(
      imagePath.startsWith("data:")
        ? Buffer.from(await (await fetch(imagePath)).arrayBuffer())
        : imagePath,
    );
    return image as unknown as HTMLImageElement;
  } catch (cause) {
    throw new Error(`Could not load image: ${imagePath.slice(0, 200)}`, { cause });
  }
}
