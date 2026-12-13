import { SlideAnimation } from "../../types/SlideAnimation";
import { getAnimationSchedule } from "./getAnimationSchedule";

export function getSlideAnimationDuration(slideAnimation: SlideAnimation): number {
  return Math.max(0, ...getAnimationSchedule(slideAnimation).map(({ endTime }) => endTime));
}
