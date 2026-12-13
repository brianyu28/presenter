import { SVG } from "../../objects/SVG";
import { ObjectType } from "../../types/ObjectType";
import { Presentation } from "../../types/Presentation";
import { getPresentationObjects } from "./getPresentationObjects";

/**
 * Extracts all SVG objects from slides and returns a mapping from image ID to URL.
 * In the case of SVGs, the image URL and path are both the SVG string itself.
 * SVG strings are transformed into data URLs in the image loading process.
 */
export function getSvgImageUrlById(presentation: Presentation): Record<string, string> {
  const svgStrings: Record<string, string> = {};

  for (const object of getPresentationObjects(presentation)) {
    if (object.objectType === ObjectType.SVG) {
      const { svg } = object as SVG;
      if (svg !== undefined && svg.length > 0) {
        svgStrings[svg] = svg;
      }
    }
  }

  return svgStrings;
}
