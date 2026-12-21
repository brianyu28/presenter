import type { WindowBounds } from "../renderer/browser-canvas/utils/controls/fullscreen";
import { Presentation } from "../types/Presentation";
import { getDeckId } from "./deckId";
import { getNavigatorUrl, NAVIGATOR_BOUNDS_KEY } from "./link";

const DEFAULT_BOUNDS: WindowBounds = { left: 40, top: 60, width: 1200, height: 760 };

/**
 * Opens the deck's navigator in a window of its own, or brings it forward if it's open. Pass
 * bounds to place it, like on the laptop's screen when the deck is on a projector.
 */
export function openNavigatorWindow(
  presentation: Presentation,
  bounds: WindowBounds | null = null,
): Window | null {
  const { left, top, width, height } = bounds ?? loadBounds() ?? DEFAULT_BOUNDS;
  const features = `popup,left=${left},top=${top},width=${width},height=${height}`;
  // Opening by name without an address finds a navigator that's already open, without reloading
  const name = `presenter-navigator:${presentation.title}:${getDeckId()}`;
  const navigatorWindow = window.open("", name, features);
  if (navigatorWindow === null) {
    console.warn("Couldn't open the navigator. Allow pop-ups for this page and try again.");
    return null;
  }
  if (isBlank(navigatorWindow)) {
    navigatorWindow.location.replace(getNavigatorUrl());
  } else {
    if (bounds !== null) {
      navigatorWindow.moveTo(left, top);
      navigatorWindow.resizeTo(width, height);
    }
    // Browsers can ignore focusing another window, but bring a window forward when it's opened by
    // name with an address, which loads the navigator again
    setTimeout(() => {
      if (!hasFocus(navigatorWindow)) {
        window.open(getNavigatorUrl(), name);
      }
    }, FOCUS_CHECK_DELAY);
  }
  navigatorWindow.focus();
  return navigatorWindow;
}

/** How long to wait for an open navigator to take focus, in milliseconds. */
const FOCUS_CHECK_DELAY = 150;

/** Whether a window was just opened rather than found open, which can be on another page. */
function isBlank(target: Window): boolean {
  try {
    return target.location.href === "about:blank";
  } catch {
    return false;
  }
}

function hasFocus(target: Window): boolean {
  try {
    return target.document.hasFocus();
  } catch {
    return true;
  }
}

function loadBounds(): WindowBounds | null {
  try {
    const bounds = JSON.parse(
      localStorage.getItem(NAVIGATOR_BOUNDS_KEY) ?? "null",
    ) as WindowBounds | null;
    if (
      bounds !== null &&
      [bounds.left, bounds.top, bounds.width, bounds.height].every(Number.isFinite) &&
      bounds.width >= 400 &&
      bounds.height >= 300
    ) {
      return bounds;
    }
  } catch {
    // Use the default
  }
  return null;
}
