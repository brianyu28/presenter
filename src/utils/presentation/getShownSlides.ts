import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { SlideLayer, SlideLayerInfo } from "../../types/SlideLayer";
import { SlideObject } from "../../types/SlideObject";
import { checkListItems } from "../core/checkListItems";

interface ShownSlides extends Pick<Presentation, "background" | "foreground"> {
  /** The presentation's slides when these were made, since its list can change */
  readonly slides: readonly Slide[];
  readonly shown: readonly Slide[];
}

/** Kept so that objects that a function makes are the same ones each time a slide is drawn */
const shownSlides = new WeakMap<Presentation, ShownSlides>();

/**
 * Returns a presentation's slides as they're shown, with the presentation's `background` and
 * `foreground` around each one's own objects. Slides without either are returned as they are.
 */
export function getShownSlides(presentation: Presentation): readonly Slide[] {
  const { background, foreground, slides } = presentation;
  const previous = shownSlides.get(presentation);
  if (
    previous?.slides.length === slides.length &&
    previous.slides.every((slide, index) => slide === slides[index]) &&
    previous.background === background &&
    previous.foreground === foreground
  ) {
    return previous.shown;
  }

  const shown = slides.map((slide, index) => {
    const info: SlideLayerInfo = { slideNumber: index + 1, slideCount: slides.length };
    const [behind, inFront] = (["background", "foreground"] as const).map((name) => {
      const layer = slide[name] === undefined ? presentation[name] : slide[name];
      return getLayerObjects(layer, info, name);
    }) as [readonly SlideObject[], readonly SlideObject[]];
    return behind.length + inFront.length === 0
      ? slide
      : {
          ...slide,
          background: null,
          foreground: null,
          objects: [...behind, ...slide.objects, ...inFront],
        };
  });
  shownSlides.set(presentation, { background, foreground, shown, slides: [...slides] });
  return shown;
}

function getLayerObjects(
  layer: SlideLayer | null | undefined,
  info: SlideLayerInfo,
  name: string,
): readonly SlideObject[] {
  const objects = (typeof layer === "function" ? layer(info) : layer) ?? [];
  checkListItems(objects, `the ${name} of slide ${info.slideNumber}`, true);
  return objects;
}
