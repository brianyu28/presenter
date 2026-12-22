import { SVG } from "../../objects/SVG";
import { WebView } from "../../objects/WebView";
import { ObjectType } from "../../types/ObjectType";
import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";
import { getPresentationObjects } from "./getPresentationObjects";

interface ImagePathObject {
  readonly imagePath?: string | null;
  readonly fallbackImagePath?: string | null;
}

/**
 * Maps the ID of every image in a presentation to its URL or raw SVG. Images without an ID are
 * identified by their path, and SVG objects by their SVG.
 */
export function getImageUrlById(presentation: Presentation): Record<string, string> {
  const urlById: Record<string, string> = {};

  for (const object of getPresentationObjects(presentation)) {
    const { imagePath, fallbackImagePath } = object as SlideObject & ImagePathObject;
    const svg = object.objectType === ObjectType.SVG ? (object as SVG).svg : null;
    const poster = object.objectType === ObjectType.WEB_VIEW ? (object as WebView).poster : null;
    for (const url of [imagePath, fallbackImagePath, svg, poster]) {
      if (url) {
        urlById[url] = url;
      }
    }
  }

  return { ...urlById, ...presentation.resources.images };
}
