import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { setupKeyEventListeners } from "./setupKeyEventListeners";

describe("setupKeyEventListeners", () => {
  test.each([
    { keys: ["g", "3", "Enter"], expected: [[2, 0]] },
    { keys: ["g", "A", "Shift", "Enter"], expected: [[1, 0]] },
    { keys: ["g", "Enter"], expected: [] },
    { keys: ["g", "4", "Enter"], expected: [] },
  ])("typing $keys jumps to $expected", ({ keys, expected }) => {
    const element = document.createElement("div");
    const onRenderSlide = jest.fn();
    setupKeyEventListeners(
      Presentation({ slides: [Slide(), Slide({ shortcut: "A" }), Slide()] }),
      element,
      { textCommand: null, previousPosition: null, shortcuts: {} },
      { onNext: jest.fn(), onPrevious: jest.fn(), onRenderSlide, onShowNavigator: jest.fn() },
    );

    keys.forEach((key) => element.dispatchEvent(new KeyboardEvent("keyup", { key, code: key })));
    expect(onRenderSlide.mock.calls).toEqual(expected);
  });
});
