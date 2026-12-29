import { Presentation } from "../../types/Presentation";
import { getImageUrlById, getObjectImageIds } from "./getImageUrlById";
import { getObjectsBySlide } from "./getPresentationObjects";

interface ImageLoadOrder {
  /** IDs of the images to wait for before showing the slide. */
  readonly needed: string[];
  /** IDs of the others, with the ones on the slides that come next first. */
  readonly rest: string[];
}

/** Returns the order to load a presentation's images in, to show one of its slides soonest. */
export function getImageLoadOrder(presentation: Presentation, slideIndex: number): ImageLoadOrder {
  const urlById = getImageUrlById(presentation);
  const bySlide = getObjectsBySlide(presentation).map((objects) =>
    objects.flatMap(getObjectImageIds),
  );
  const placed = new Set(bySlide.flat());
  // Only a custom renderer could use an image that isn't on any slide, so it could be on this one
  const unplaced = Object.keys(urlById).filter((id) => !placed.has(id));

  const needed = new Set([...(bySlide[slideIndex] ?? []), ...unplaced]);
  const others = [...bySlide.slice(slideIndex + 1), ...bySlide.slice(0, slideIndex)].flat();
  const rest = new Set(others.filter((id) => !needed.has(id)));
  const isKnown = (id: string) => urlById[id] !== undefined;
  return { needed: [...needed].filter(isKnown), rest: [...rest].filter(isKnown) };
}
