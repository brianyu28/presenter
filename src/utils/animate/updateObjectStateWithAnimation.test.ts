import { Circle } from "../../objects/Circle";
import { Rectangle } from "../../objects/Rectangle";
import { Text } from "../../objects/Text";
import { Animate } from "../../types/Animate";
import { SlideObject } from "../../types/SlideObject";
import { TextParagraph } from "../../types/TextParagraph";
import { TextUnit } from "../../types/TextUnit";
import { retypeText } from "../interpolate/textInterpolators";
import { getTextContent } from "../objects/text/getTextContent";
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

  /** Returns what a text object shows partway through an animation, as plain text. */
  function showsAt(text: Text, animation: Animate<Text>, buildTime: number | null) {
    const objectState = new Map<SlideObject, SlideObject>([[text, text]]);
    updateObjectStateWithAnimation(objectState, animation, buildTime);
    const content = getTextContent(objectState.get(text) as Text);
    return typeof content === "string"
      ? content
      : content
          .map((paragraph) =>
            (Array.isArray(paragraph) ? paragraph : paragraph.units)
              .map((unit) => (typeof unit === "string" ? unit : unit.text))
              .join(""),
          )
          .join("\n");
  }

  test.each([
    { from: 0, to: 85, format: null, expected: "43" },
    { from: 1.5, to: 2.25, format: null, expected: "1.88" },
    { from: 0, to: 0.5, format: { style: "percent" } as const, expected: "25%" },
    { from: -2, to: 1, format: null, expected: "0" },
  ])("counts from $from to $to, rounded like its ends", ({ from, to, format, expected }) => {
    const text = Text(from, { format });
    const animation = Animate(text, { value: to }, { duration: 1000, easing: (t) => t });
    expect(showsAt(text, animation, from === -2 ? 667 : 500)).toBe(expected);
  });

  test("rounds a number as usual once it's finished counting", () => {
    const text = Text(0);
    const animation = Animate(text, { value: 2.5 }, { duration: 1000, easing: (t) => t });
    expect(showsAt(text, animation, null)).toBe("2.5");
  });

  test("fades the old text out and then the new text in", () => {
    const text = Text("Draft");
    const animation = Animate(text, { text: "Final" }, { duration: 1000, easing: (t) => t });
    expect(showsAt(text, animation, 250)).toBe("Draft");
    expect(showsAt(text, animation, 750)).toBe("Final");

    const objectState = new Map<SlideObject, SlideObject>([[text, text]]);
    updateObjectStateWithAnimation(objectState, animation, 250);
    const [paragraph] = getTextContent(objectState.get(text) as Text) as TextParagraph[];
    expect((paragraph!.units[0] as TextUnit).color!.alpha).toBeCloseTo(0.5);
  });

  test("retypes text from where it starts to differ", () => {
    const text = Text("Hello, world");
    const animation = Animate(
      text,
      { text: "Hello, there" },
      { duration: 1000, easing: (t) => t, interpolators: [retypeText] },
    );
    expect(showsAt(text, animation, 250)).toBe("Hello, wor");
    expect(showsAt(text, animation, 750)).toBe("Hello, th");
    expect(showsAt(text, animation, null)).toBe("Hello, there");
  });
});
