/** Full screen, with the prefixed versions that older Safari on iPad has. */

interface PrefixedDocument {
  readonly webkitFullscreenElement?: Element | null;
  readonly webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?(): Promise<void> | void;
}

interface PrefixedElement {
  webkitRequestFullscreen?(): Promise<void> | void;
}

interface ScreenDetailed extends Screen {
  readonly availLeft: number;
  readonly availTop: number;
  readonly isInternal: boolean;
}

interface ScreenDetails {
  readonly screens: readonly ScreenDetailed[];
  readonly currentScreen: ScreenDetailed;
}

/** Where to put a window: on a screen, in screen pixels. */
export interface WindowBounds {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export function isFullscreenSupported(): boolean {
  const prefixed = document as Document & PrefixedDocument;
  return document.fullscreenEnabled === true || prefixed.webkitFullscreenEnabled === true;
}

export function getFullscreenElement(): Element | null {
  const prefixed = document as Document & PrefixedDocument;
  return document.fullscreenElement ?? prefixed.webkitFullscreenElement ?? null;
}

/** Shows an element full screen, or leaves full screen if anything is. */
export async function toggleFullscreen(element: Element): Promise<void> {
  try {
    if (getFullscreenElement() !== null) {
      const prefixed = document as Document & PrefixedDocument;
      await (document.exitFullscreen?.() ?? prefixed.webkitExitFullscreen?.());
    } else {
      const prefixed = element as Element & PrefixedElement;
      await (element.requestFullscreen?.() ?? prefixed.webkitRequestFullscreen?.());
    }
  } catch (error) {
    console.warn("Couldn't change full screen:", error);
  }
}

/** Whether this computer has more than one screen, like a laptop with a projector. */
export function hasExtendedScreen(): boolean {
  return (
    typeof (window as Window & { getScreenDetails?: unknown }).getScreenDetails === "function" &&
    (window.screen as Screen & { isExtended?: boolean }).isExtended === true
  );
}

/**
 * Shows an element full screen on another screen, like a projector, and returns where the
 * navigator should go: on the laptop's own screen. Returns `null` if the browser can't, or isn't
 * allowed to, place windows on screens.
 */
export async function fullscreenOnOtherScreen(element: Element): Promise<WindowBounds | null> {
  const getScreenDetails = (window as Window & { getScreenDetails?: () => Promise<ScreenDetails> })
    .getScreenDetails;
  if (typeof getScreenDetails !== "function") {
    return null;
  }
  try {
    const { screens, currentScreen } = await getScreenDetails.call(window);
    // Laptops show the slides on the other screen; otherwise, on whichever this window isn't on
    const own = screens.find((screen) => screen.isInternal) ?? currentScreen;
    const other = screens.find((screen) => screen !== own);
    if (other === undefined) {
      return null;
    }
    await element.requestFullscreen({ screen: other } as FullscreenOptions);
    return {
      left: own.availLeft,
      top: own.availTop,
      width: own.availWidth,
      height: own.availHeight,
    };
  } catch (error) {
    console.warn("Couldn't present on another screen:", error);
    return null;
  }
}

interface WakeLockSentinel {
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
}

/** Keeps the screen on while the deck is full screen, so it doesn't sleep in the middle of a talk. */
export function keepScreenOnWhileFullscreen(signal: AbortSignal): void {
  const wakeLock = (
    navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<WakeLockSentinel> } }
  ).wakeLock;
  if (wakeLock === undefined) {
    return;
  }
  let sentinel: WakeLockSentinel | null = null;
  const update = async () => {
    const shouldLock = getFullscreenElement() !== null && document.visibilityState === "visible";
    if (shouldLock && sentinel === null) {
      try {
        sentinel = await wakeLock.request("screen");
        sentinel.addEventListener("release", () => {
          sentinel = null;
        });
      } catch {
        // Not allowed, like in low-power mode
      }
    } else if (!shouldLock && sentinel !== null) {
      void sentinel.release();
      sentinel = null;
    }
  };
  document.addEventListener("fullscreenchange", update, { signal });
  document.addEventListener("webkitfullscreenchange", update, { signal });
  document.addEventListener("visibilitychange", update, { signal });
  signal.addEventListener("abort", () => {
    void sentinel?.release();
  });
}
