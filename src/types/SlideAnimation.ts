import { Animate } from "./Animate";
import { Pause } from "./Pause";
import { SlideObject } from "./SlideObject";
import { Update } from "./Update";

export type UnitSlideAnimation = Animate<SlideObject> | Update<SlideObject> | Pause;

/**
 * A build: an animation, or a list of animations that play together. Lists can be inside other
 * lists, which is the same as writing all of their animations in one list.
 */
export type SlideAnimation = UnitSlideAnimation | SlideAnimation[];
