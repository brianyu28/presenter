import { BrowserCanvasObjectRendererArgs } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { getVisibleTransform } from "../../renderer/browser-canvas/utils/getVisibleTransform";
import { cropToVisible } from "../../renderer/browser-canvas/utils/handlers/cropToVisible";
import { getLinkAreas } from "../../renderer/browser-canvas/utils/handlers/getLinkAreas";
import { BoundingBox } from "../../types/BoundingBox";
import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";
import { transformBox } from "../../utils/layout/affine";
import { ExportedLink, getExportedLink } from "./getExportedLink";

export interface DrawnLink {
  /** Where it is on the slide */
  readonly box: BoundingBox;
  readonly target: ExportedLink;
}

/** Returns the links that an object has as it's being drawn, for a file that doesn't have the object. */
export function getDrawnLinks(
  args: BrowserCanvasObjectRendererArgs<SlideObject>,
  presentation: Presentation,
): DrawnLink[] {
  const toSlide = getVisibleTransform(args);
  if (toSlide === null) {
    return [];
  }
  return getLinkAreas(args).flatMap(({ box: wholeBox, link }) => {
    const target = getExportedLink(link, presentation);
    const box = cropToVisible(wholeBox, toSlide, args.visibleBox);
    return target === null || box === null ? [] : [{ box: transformBox(toSlide, box), target }];
  });
}
