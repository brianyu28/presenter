import { getDrawingVersion } from "../../computed/drawingVersion";
import { liveStore } from "../../live/values/liveStore";
import { Slide } from "../../types/Slide";
import { SlideTransition } from "../../types/SlideTransition";
import { variableStore, VariableValues } from "../../variables/variableStore";
import { createMatchSlide, MatchSlideOptions } from "./createMatchSlide";

interface MadeSlide {
  readonly from: Slide;
  readonly transition: SlideTransition;
  readonly version: string;
  /** Variables that the transition depends on, like for where an object is */
  readonly variables: VariableValues;
  readonly slide: Slide;
}

/** The last transition made to each slide, which is used for each frame that it plays */
const madeSlides = new WeakMap<Slide, MadeSlide>();

/** Returns a slide whose only build is the transition from one slide to another. */
export function getTransitionSlide(
  from: Slide,
  to: Slide,
  transition: SlideTransition,
  options: MatchSlideOptions,
): Slide {
  // Objects can measure differently once fonts or images load or live values change
  const version = `${getDrawingVersion()}:${liveStore.version}`;
  const made = madeSlides.get(to);
  if (
    made?.from === from &&
    made.transition === transition &&
    made.version === version &&
    variableStore.areCurrent(made.variables)
  ) {
    return made.slide;
  }
  const { value: slide, reads: variables } = variableStore.track(() =>
    createMatchSlide(from, to, transition, options),
  );
  madeSlides.set(to, { from, transition, version, variables, slide });
  return slide;
}
