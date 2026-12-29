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
      {
        onNext: jest.fn(),
        onPrevious: jest.fn(),
        onRenderSlide,
        onShowNavigator: jest.fn(),
        onToggleBlank: jest.fn(),
      },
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
      {
        onNext,
        onPrevious,
        onRenderSlide: jest.fn(),
        onShowNavigator: jest.fn(),
        onToggleBlank: jest.fn(),
      },
    );

    element.dispatchEvent(new KeyboardEvent("keyup", { key: "PageDown", code: "PageDown" }));
    expect([onNext.mock.calls.length, onPrevious.mock.calls.length]).toEqual([1, 0]);
    element.dispatchEvent(new KeyboardEvent("keyup", { key: "PageUp", code: "PageUp" }));
    expect([onNext.mock.calls.length, onPrevious.mock.calls.length]).toEqual([1, 1]);
  });

  test("B and . blank the screen, except in other shortcuts", () => {
    const element = document.createElement("div");
    const onToggleBlank = jest.fn();
    setupKeyEventListeners(
      Presentation({ slides: [Slide(), Slide({ shortcut: "b" })] }),
      element,
      { textCommand: null, previousPosition: null, shortcuts: {} },
      {
        onNext: jest.fn(),
        onPrevious: jest.fn(),
        onRenderSlide: jest.fn(),
        onShowNavigator: jest.fn(),
        onToggleBlank,
      },
    );
    const press = (key: string, altKey: boolean = false) => {
      // Alt is let go first
      element.dispatchEvent(new KeyboardEvent("keydown", { key, code: "KeyB", altKey }));
      element.dispatchEvent(new KeyboardEvent("keyup", { key, code: "KeyB" }));
    };

    press("g");
    press("b");
    element.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter" }));
    press("b", true);
    expect(onToggleBlank).toHaveBeenCalledTimes(0);
    press("b");
    press(".");
    expect(onToggleBlank).toHaveBeenCalledTimes(2);
  });
});
