import { Slide } from "../../types/Slide";

/**
 * Returns a slide with more added to it, for functions that make slides from a template. The
 * extension's objects go in front of the slide's own, and its animations play after the slide's
 * own. Its other options, like `title` and `notes`, replace the slide's.
 */
export function extendSlide(slide: Slide, extension: Partial<Slide> | null = null): Slide {
  if (extension === null) {
    return slide;
  }
  const { animations = [], extras = [], objects = [], ...options } = extension;
  const definedOptions = Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined),
  );
  return {
    ...slide,
    ...definedOptions,
    objects: [...slide.objects, ...objects],
    animations: [...slide.animations, ...animations],
    extras: [...slide.extras, ...extras],
  };
}
