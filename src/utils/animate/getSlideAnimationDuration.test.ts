import { Rectangle } from "../../objects/Rectangle";
import { Animate } from "../../types/Animate";
import { Pause } from "../../types/Pause";
import { Update } from "../../types/Update";
import { getSlideAnimationDuration } from "./getSlideAnimationDuration";

describe("getSlideAnimationDuration", () => {
  const rectangle = Rectangle();
  const update = Update(rectangle, { x: 2 });

  test.each([
    { block: false, expected: 800 },
    { block: true, expected: 1000 },
  ])("waits for an update after a pause when block is $block", ({ block, expected }) => {
    const animate = Animate(rectangle, { x: 1 }, { duration: 200, block });
    expect(getSlideAnimationDuration([animate, Pause(800), update])).toBe(expected);
  });
});
