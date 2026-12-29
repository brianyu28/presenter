import { Slide } from "../../types/Slide";

/**
 * Returns the index of a slide, given its index or its title, or -1 if there isn't one. A title can
 * also be written like the address of a heading, such as `key-results` for "Key results".
 */
export function findSlideIndex(slides: readonly Slide[], slide: string | number): number {
  if (typeof slide === "number") {
    return slides[slide] === undefined ? -1 : slide;
  }
  const index = slides.findIndex(({ title }) => title === slide);
  return index === -1 ? slides.findIndex(({ title }) => getHeadingId(title) === slide) : index;
}

function getHeadingId(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}
