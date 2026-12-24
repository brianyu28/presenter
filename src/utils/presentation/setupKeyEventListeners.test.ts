import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { setupKeyEventListeners } from "./setupKeyEventListeners";

describe("setupKeyEventListeners", () => {
  test.each([
    { keys: ["g", "3", "Enter"], expected: [[2, 0, false]] },
    { keys: ["g", "A", "Shift", "Enter"], expected: [[1, 0, false]] },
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

  test("clickers' Page Down and Page Up change slides", () => {
    const element = document.createElement("div");
    const onNext = jest.fn();
    const onPrevious = jest.fn();
    setupKeyEventListeners(
      Presentation({ slides: [Slide()] }),
      element,
      { textCommand: null, previousPosition: null, shortcuts: {} },
      { onNext, onPrevious, onRenderSlide: jest.fn(), onShowNavigator: jest.fn() },
    );

    element.dispatchEvent(new KeyboardEvent("keyup", { key: "PageDown", code: "PageDown" }));
    expect([onNext.mock.calls.length, onPrevious.mock.calls.length]).toEqual([1, 0]);
    element.dispatchEvent(new KeyboardEvent("keyup", { key: "PageUp", code: "PageUp" }));
    expect([onNext.mock.calls.length, onPrevious.mock.calls.length]).toEqual([1, 1]);
  });
});
