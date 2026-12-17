import { Circle } from "../../objects/Circle";
import { Rectangle } from "../../objects/Rectangle";
import { Text } from "../../objects/Text";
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

  test("applies changes in the order they start, whatever order they're written in", () => {
    const rectangle = Rectangle({ x: 0 });
    const objectState = new Map<SlideObject, SlideObject>([[rectangle, rectangle]]);
    const later = Animate(rectangle, { x: 0 }, { delay: 2000, duration: 1000 });
    const earlier = Animate(rectangle, { x: 100 }, { delay: 0, duration: 1000 });
    updateObjectStateWithAnimation(objectState, [later, earlier], null);
    expect(objectState.get(rectangle)).toMatchObject({ x: 0 });
  });

  test("easings can overshoot positions, but not properties with a valid range", () => {
    const circle = Circle({ x: 0, radius: 0, opacity: 0 });
    const objectState = new Map<SlideObject, SlideObject>([[circle, circle]]);
    const animation = Animate(
      circle,
      { x: 100, radius: 100, opacity: 1 },
      { duration: 1000, easing: () => -0.1 },
    );
    updateObjectStateWithAnimation(objectState, animation, 500);
    expect(objectState.get(circle)).toMatchObject({ x: -10, radius: 0, opacity: 0 });
  });

  test("animates a paragraph count of null as the number of paragraphs", () => {
    const text = Text("One\nTwo\nThree\nFour", { paragraphs: 2 });
    const objectState = new Map<SlideObject, SlideObject>([[text, text]]);
    const animation = Animate(text, { paragraphs: null }, { duration: 1000, easing: (t) => t });
    updateObjectStateWithAnimation(objectState, animation, 500);
    expect(objectState.get(text)).toMatchObject({ paragraphs: 3 });
  });
});
