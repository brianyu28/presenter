import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";
import { getObjectKind } from "../objects/objectKinds";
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
    for (const url of getObjectImageUrls(object)) {
      urlById[url] = url;
    }
  }

  return { ...urlById, ...presentation.resources.images };
}

/** Returns the URL or raw SVG of each image that an object has itself, rather than by its ID. */
export function getObjectImageUrls(object: SlideObject): string[] {
  const { imagePath, fallbackImagePath } = object as SlideObject & ImagePathObject;
  const images = getObjectKind(object)?.getImages?.(object) ?? [];
  return [imagePath, fallbackImagePath, ...images].filter((url) => !!url) as string[];
}
