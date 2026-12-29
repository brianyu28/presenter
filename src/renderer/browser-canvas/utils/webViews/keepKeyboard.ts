interface Options {
  /** Whether a page gives the keyboard back once the pointer leaves it. */
  readonly releasesPages: () => boolean;
  /** Gives the keyboard to the presentation, once nothing in the web view has it. */
  readonly onRelease: () => void;
}

interface KeyboardKeeper {
  /** Gives the keyboard back now, if something in the web view has it. */
  readonly release: () => void;
  readonly destroy: () => void;
}

const CONTROL_INPUT_TYPES: ReadonlySet<string> = new Set([
  ...["button", "checkbox", "file", "image", "radio", "range", "reset", "submit"],
]);

/**
 * Gives the keyboard back to the presentation after someone uses a web view, since keys go to
 * whatever was clicked last.
 */
export function keepKeyboard(
  root: HTMLElement,
  { onRelease, releasesPages }: Options,
): KeyboardKeeper {
  const controller = new AbortController();
  const { signal } = controller;
  const getFocused = () => (root.contains(document.activeElement) ? document.activeElement : null);

  const release = () => {
    const focused = getFocused();
    if (focused === null) {
      return;
    }
    (focused as HTMLElement).blur();
    if ((focused as HTMLElement).isContentEditable) {
      // Safari gives the keyboard back to an editor on the next key if its cursor is still there
      window.getSelection()?.removeAllRanges();
    }
    onRelease();
  };

  // Buttons and sliders don't need the keyboard after a click. Someone who gets to one with Tab
  // does, to press it with Space.
  let isUsingPointer = false;
  const releaseControl = () => {
    if (isUsingPointer && isControl(getFocused())) {
      release();
    }
  };
  root.addEventListener("pointerdown", () => (isUsingPointer = true), { capture: true, signal });
  root.addEventListener("click", releaseControl, { signal });
  // A slider can be let go of anywhere, and then isn't clicked
  window.addEventListener("pointerup", releaseControl, { signal });

  root.addEventListener(
    "keydown",
    (event) => {
      isUsingPointer = false;
      // An editor can use Escape itself, like to close a list of suggestions
      if (event.key === "Escape" && !event.defaultPrevented) {
        release();
      }
    },
    { signal },
  );

  // Keys that are pressed inside a page never get here, so the pointer is the only sign of it
  root.addEventListener(
    "pointerout",
    ({ target }) => {
      if (target instanceof HTMLIFrameElement && target === getFocused() && releasesPages()) {
        release();
      }
    },
    { signal },
  );

  return {
    release,
    destroy: () => {
      controller.abort();
      release();
    },
  };
}

/** Whether an element is used by clicking it, rather than by typing in it. */
function isControl(element: Element | null): boolean {
  return (
    element !== null &&
    (element.matches("a, button, summary") ||
      (element instanceof HTMLInputElement && CONTROL_INPUT_TYPES.has(element.type)))
  );
}
