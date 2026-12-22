import { getDrawingVersion } from "../../computed/drawingVersion";
import { liveStore } from "../../live/values/liveStore";
import { UnifiedCanvasContext } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { Size } from "../../types/Size";
import { Slide } from "../../types/Slide";
import { SlideTransition } from "../../types/SlideTransition";
import { createMatchSlide } from "./createMatchSlide";

interface MadeSlide {
  readonly from: Slide;
  readonly transition: SlideTransition;
  readonly version: string;
  readonly slide: Slide;
}

/** The last transition made to each slide, which is used for each frame that it plays */
const madeSlides = new WeakMap<Slide, MadeSlide>();

/** Returns a slide whose only build is the transition from one slide to another. */
export function getTransitionSlide(
  from: Slide,
  to: Slide,
  transition: SlideTransition,
  options: { readonly ctx: UnifiedCanvasContext; readonly slideSize: Size },
): Slide {
  // Objects can measure differently once fonts load or live values change
  const version = `${getDrawingVersion()}:${liveStore.version}`;
  const made = madeSlides.get(to);
  if (made?.from === from && made.transition === transition && made.version === version) {
    return made.slide;
  }
  const slide = createMatchSlide(from, to, transition, options);
  madeSlides.set(to, { from, transition, version, slide });
  return slide;
}
