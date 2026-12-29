import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";
import { getObjectKind } from "../objects/objectKinds";
import { getPresentationObjects } from "./getPresentationObjects";

/**
 * Maps the ID of every image in a presentation to its URL or raw SVG. Images that aren't in the
 * presentation's resources are identified by their path, and SVG objects by their SVG.
 */
export function getImageUrlById(presentation: Presentation): Record<string, string> {
  const urlById: Record<string, string> = {};

  for (const object of getPresentationObjects(presentation)) {
    for (const id of getObjectImageIds(object)) {
      urlById[id] = id;
    }
  }

  return { ...urlById, ...presentation.resources.images };
}

/** Returns the ID, path, or raw SVG of each image that an object needs. */
export function getObjectImageIds(object: SlideObject): string[] {
  const images = getObjectKind(object)?.getImages?.(object) ?? [];
  return images.filter((id) => !!id) as string[];
}
