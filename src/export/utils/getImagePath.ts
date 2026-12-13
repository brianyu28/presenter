import path from "path";

import { isRawSvg } from "../../utils/image/isRawSvg";
import { isUrl } from "../../utils/image/isUrl";

/**
 * Returns an image's path within the directory of resources. Full URLs and raw SVGs aren't files,
 * so they're returned unchanged.
 */
export function getImagePath(source: string, resourcePathPrefix: string): string {
  return isUrl(source) || isRawSvg(source) ? source : path.join(resourcePathPrefix, source);
}
