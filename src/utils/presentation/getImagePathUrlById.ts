import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";
import { getPresentationObjects } from "./getPresentationObjects";

interface ImagePathObject {
  readonly imagePath?: string | null;
  readonly fallbackImagePath?: string | null;
}

export function getImagePathUrlById(presentation: Presentation): Record<string, string> {
  const imageUrls: Record<string, string> = {};

  for (const object of getPresentationObjects(presentation)) {
    const { imagePath, fallbackImagePath } = object as SlideObject & ImagePathObject;
    for (const path of [imagePath, fallbackImagePath]) {
      if (path !== undefined && path !== null && path.length > 0) {
        imageUrls[path] = path;
      }
    }
  }

  return imageUrls;
}
