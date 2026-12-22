import path from "path";
import { fileURLToPath } from "url";

import { isRawSvg } from "../../utils/image/isRawSvg";
import { isUrl } from "../../utils/image/isUrl";

/**
 * Returns the path of an image, which is within the directory of resources unless it's a `file:`
 * URL. Other URLs and raw SVGs aren't files, so they're returned unchanged.
 */
export function getImagePath(source: string, resourcePathPrefix: string): string {
  if (source.startsWith("file:")) {
    return fileURLToPath(source);
  }
  return isUrl(source) || isRawSvg(source) ? source : path.join(resourcePathPrefix, source);
}
