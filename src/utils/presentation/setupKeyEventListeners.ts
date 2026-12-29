import { Presentation } from "../../types/Presentation";
import { ShortcutState } from "../../types/ShortcutState";
import { hasModifierKey } from "../dom/hasModifierKey";
import { isInteractiveElement } from "../dom/isInteractiveElement";
import { getPresentationShortcuts } from "./getPresentationShortcuts";
import { resolvePresentationShortcutCommand } from "./resolvePresentationShortcutCommand";

interface Callbacks {
  readonly onNext: (skipIntermediateBuilds: boolean) => void;
  readonly onPrevious: (skipIntermediateBuilds: boolean) => void;
  /** `isReturning` is whether it's going back to where it was before the last shortcut. */
  readonly onRenderSlide: (
    slideIndex: number | null,
    buildIndex: number,
    isReturning: boolean,
  ) => void;
  readonly onShowNavigator: () => void;
  /** Turns the screen black, or shows the slides again. */
  readonly onToggleBlank: () => void;
}

interface Options {
  // For non-full-screen presentations, click should focus the presentation to accept keyboard events
  readonly focusOnPointerDown?: boolean;
  readonly keyEventTarget?: HTMLElement | Window;
  // Allows callers to remove all listeners created by this setup call at once.
  readonly signal?: AbortSignal;
}

export function setupKeyEventListeners(
  presentation: Presentation,
  element: HTMLElement,
  shortcutState: ShortcutState,
  { onNext, onPrevious, onRenderSlide, onShowNavigator, onToggleBlank }: Callbacks,
  { focusOnPointerDown = false, keyEventTarget = element, signal }: Options = {},
) {
  shortcutState.shortcuts = getPresentationShortcuts(presentation);
  const listenerOptions = signal === undefined ? undefined : { signal };

  /** Goes to the build that a command refers to, and returns whether there is one. */
  const runCommand = (command: string): boolean => {
    const slideCount = presentation.slides.length;
    const target = resolvePresentationShortcutCommand(shortcutState, command, slideCount);
    if (target !== null) {
      const isReturning = target === shortcutState.previousPosition;
      onRenderSlide(target.slideIndex, target.buildIndex, isReturning);
    }
    return target !== null;
  };

  if (focusOnPointerDown) {
    if (!element.hasAttribute("tabindex")) {
      element.tabIndex = -1;
    }
    element.addEventListener(
      "pointerdown",
      (event) => {
        if (isInteractiveElement(event.target)) {
          return;
        }

        element.focus({ preventScroll: true });
      },
      listenerOptions,
    );
  }

  // Keep navigation keys from also scrolling the page that a presentation is embedded in
  element.addEventListener(
    "keydown",
    (event) => {
      if (event.target === element && getNavigationDirection(event) !== null) {
        event.preventDefault();
      }
    },
    listenerOptions,
  );

  // A modifier can be let go before the key that it's for
  let isModified = false;
  keyEventTarget.addEventListener(
    "keydown",
    (event) => {
      isModified = hasModifierKey(event as KeyboardEvent);
    },
    listenerOptions,
  );

  keyEventTarget.addEventListener(
    "keyup",
    (event) => {
      const keyEvent = event as KeyboardEvent;
      if (isInteractiveElement(keyEvent.target)) {
        return;
      }

      // Reset command
      if (keyEvent.code === "Escape") {
        shortcutState.textCommand = null;
        return;
      }

      // Next or previous slide
      const direction = getNavigationDirection(keyEvent);
      if (direction !== null) {
        shortcutState.textCommand = null;
        const onNavigate = direction === "next" ? onNext : onPrevious;
        onNavigate(keyEvent.shiftKey);
        return;
      }

      const altCommand = getAltShortcutCommand(keyEvent);
      if (altCommand !== null) {
        shortcutState.textCommand = null;
        if (runCommand(altCommand)) {
          keyEvent.preventDefault();
        }
        return;
      }

      // Check for an active text command
      if (shortcutState.textCommand !== null) {
        // Submitting a text command
        if (keyEvent.code === "Enter") {
          const command = shortcutState.textCommand;
          shortcutState.textCommand = null;
          runCommand(command);
          return;
        } else if (keyEvent.code === "Backspace") {
          // Backspace to delete last character
          shortcutState.textCommand = shortcutState.textCommand.slice(0, -1);
        } else if (keyEvent.key.length === 1) {
          // Add character to text command, ignoring named keys like "Shift"
          shortcutState.textCommand += keyEvent.key;
        }
        return;
      }

      // The rest could be shortcuts of the browser's, like the one for finding the next match
      if (isModified || hasModifierKey(keyEvent)) {
        return;
      }

      // Start a new text command
      if (keyEvent.key === "g") {
        shortcutState.textCommand = "";
        return;
      }

      // Show navigator
      if (keyEvent.key === "`") {
        onShowNavigator();
        return;
      }

      // Blank the screen, with the keys that other presentation tools and clickers use
      if (["b", "B", "."].includes(keyEvent.key)) {
        onToggleBlank();
      }
    },
    listenerOptions,
  );
}

function getNavigationDirection(keyEvent: KeyboardEvent): "next" | "previous" | null {
  // Ignore system and browser shortcuts, such as Alt+Left to go back a page
  if (keyEvent.altKey || keyEvent.ctrlKey || keyEvent.metaKey) {
    return null;
  }

  switch (keyEvent.code) {
    case "ArrowRight":
    case "Space":
    case "PageDown": // Presentation clickers send Page Down and Page Up
      return "next";
    case "ArrowLeft":
    case "PageUp":
      return "previous";
    default:
      return null;
  }
}

function getAltShortcutCommand(keyEvent: KeyboardEvent): string | null {
  if (!keyEvent.altKey || keyEvent.ctrlKey || keyEvent.metaKey || keyEvent.shiftKey) {
    return null;
  }

  if (keyEvent.code.startsWith("Key") && keyEvent.code.length === 4) {
    return keyEvent.code.slice(3).toLowerCase();
  }

  if (keyEvent.code.startsWith("Digit") && keyEvent.code.length === 6) {
    return keyEvent.code.slice(5);
  }

  if (keyEvent.code.startsWith("Numpad") && keyEvent.code.length === 7) {
    return keyEvent.code.slice(6);
  }

  return null;
}
