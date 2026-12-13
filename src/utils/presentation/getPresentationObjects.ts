import { AnimationType } from "../../types/AnimationType";
import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";
import { updateObjectStateWithAnimation } from "../animate/updateObjectStateWithAnimation";
import { getInitialObjectState } from "./getObjectState";

/**
 * Yields every object in a presentation, including nested objects, followed by each new state that
 * an animation leaves it in. Useful for finding all of the content that a presentation can show.
 */
export function* getPresentationObjects(presentation: Presentation): Generator<SlideObject> {
  for (const slide of presentation.slides) {
    const objectState = getInitialObjectState(slide);
    yield* objectState.values();

    for (const animation of slide.animations.flat()) {
      if (animation.type === AnimationType.PAUSE) {
        continue;
      }

      updateObjectStateWithAnimation(objectState, animation);
      const currentObject = objectState.get(animation.object);
      if (currentObject !== undefined) {
        yield currentObject;
      }
    }
  }
}
