import { Rectangle } from "../../objects/Rectangle";
import { Animate } from "../../types/Animate";
import { SlideObject } from "../../types/SlideObject";
import { updateObjectStateWithAnimation } from "./updateObjectStateWithAnimation";

describe("updateObjectStateWithAnimation", () => {
  test.each([
    { duration: 1000, buildTime: 0, expected: 0 },
    { duration: 1000, buildTime: 700, expected: 50 },
    { duration: 1000, buildTime: null, expected: 100 },
    { duration: 0, buildTime: 199, expected: 0 },
    { duration: 0, buildTime: 200, expected: 100 },
  ])("animates to $expected at $buildTime of $duration ms", ({ duration, buildTime, expected }) => {
    const rectangle = Rectangle({ x: 0 });
    const objectState = new Map<SlideObject, SlideObject>([[rectangle, rectangle]]);
    const animation = Animate(rectangle, { x: 100 }, { delay: 200, duration });
    updateObjectStateWithAnimation(objectState, animation, buildTime);
    expect(objectState.get(rectangle)).toMatchObject({ x: expected });
  });
});
