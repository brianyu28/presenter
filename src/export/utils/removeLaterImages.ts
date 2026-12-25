import { rm } from "fs/promises";
import path from "path";

/**
 * Removes the images that an earlier export of a longer presentation left in a directory: the ones
 * named as this export names its own, numbered from where this export ends, up to the first number
 * that has no image. Other files are left alone, whatever they're called.
 */
export async function removeLaterImages(
  directory: string,
  imageCount: number,
  getFilename: (imageIndex: number) => string,
): Promise<void> {
  for (let imageIndex = imageCount; ; imageIndex++) {
    try {
      await rm(path.join(directory, getFilename(imageIndex)));
    } catch {
      return;
    }
  }
}
