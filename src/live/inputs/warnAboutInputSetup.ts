import { AnimationType } from "../../types/AnimationType";
import { Presentation } from "../../types/Presentation";
import { getAnimationParts } from "../../utils/animate/getAnimationParts";
import { warnOnce } from "../../utils/core/warnOnce";
import { getShownSlides } from "../../utils/presentation/getShownSlides";
import { isLiveInput, LiveInput } from "./LiveInput";

/** Points out likely mistakes with a live deck's inputs, which would otherwise be hard to notice. */
export function warnAboutInputSetup(
  presentation: Presentation,
  talkInputs: readonly LiveInput[],
): void {
  const inputById = new Map(talkInputs.map((input) => [input.id, input]));
  const openIds = new Set(inputById.keys());

  for (const slide of getShownSlides(presentation)) {
    for (const input of slide.objects.filter(isLiveInput)) {
      const other = inputById.get(input.id);
      if (other !== undefined && JSON.stringify(other.spec) !== JSON.stringify(input.spec)) {
        warnOnce(
          `Live: two different inputs have the id "${input.id}", so their answers are mixed together. Give each its own id.`,
        );
      }
      inputById.set(input.id, input);
      if (input.open === true) {
        openIds.add(input.id);
      }
    }
    for (const animation of getAnimationParts(slide.animations)) {
      if (animation.type !== AnimationType.PAUSE && isLiveInput(animation.object)) {
        const { open } = animation.props as Partial<LiveInput>;
        if (open === true) {
          openIds.add(animation.object.id);
        }
      }
    }
  }

  for (const id of inputById.keys()) {
    if (!openIds.has(id)) {
      warnOnce(
        `Live: nothing opens the input "${id}", so the audience can answer it only once you open it from the remote or navigator. Give it \`open: true\`, or add \`Open\` to a build.`,
      );
    }
  }
}
