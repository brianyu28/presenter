import { Presentation } from "../types/Presentation";
import { ShortcutState } from "../types/ShortcutState";
import { hasModifierKey } from "../utils/dom/hasModifierKey";
import { setupKeyEventListeners } from "../utils/presentation/setupKeyEventListeners";
import { createNavigatorElement, NavigatorElement } from "./createNavigatorElement";
import {
  markNavigatorClosedForHotReload,
  markNavigatorOpenForHotReload,
} from "./navigatorHotReload";

let navigatorWindow: Window | null = null;
let navigatorApi: NavigatorApi | null = null;
// Aborts listeners from the current navigator instance before replacing or closing it.
let navigatorCleanup: (() => void) | null = null;
// Stored on the navigator window to tell fresh callbacks apart from stale HMR callbacks.
const NAVIGATOR_INSTANCE_ID_KEY = "__presenterNavigatorInstanceId";

export let navigatorWindowBounds = {
  width: 700,
  height: 680,
  left: 20,
  top: 50,
};

interface Args {
  readonly presentation: Presentation;
  readonly shortcutState: ShortcutState;
  readonly onNavigateToSlide: (slideIndex: number) => void;
  readonly onRenderSlide: (slideIndex: number | null, buildIndex: number) => void;
  readonly onNext: (skipIntermediateBuilds?: boolean) => void;
  readonly onPrevious: (skipIntermediateBuilds?: boolean) => void;
  /** Called when a preview's size changes, including when it's first shown */
  readonly onResizePreview: () => void;
  // Rebuilds an already-open navigator instead of focusing and reusing it.
  readonly forceRefresh?: boolean;
}

export interface NavigatorApi extends Omit<NavigatorElement, "element"> {
  readonly close: () => void;
  readonly isOpen: () => boolean;
}

export function openNavigator({
  presentation,
  shortcutState,
  onNavigateToSlide,
  onRenderSlide,
  onNext,
  onPrevious,
  onResizePreview,
  forceRefresh = false,
}: Args): NavigatorApi | null {
  if (navigatorWindow !== null && !navigatorWindow.closed) {
    saveNavigatorWindowBounds(navigatorWindow);

    if (!forceRefresh) {
      navigatorWindow.focus();
      return navigatorApi;
    }
  }

  if (navigatorWindow === null || navigatorWindow.closed) {
    navigatorWindow = window.open("", "Navigator", getNavigatorWindowFeatures());
  }

  if (navigatorWindow === null) {
    console.error("Failed to open navigator window.");
    return null;
  }

  navigatorCleanup?.();

  const navigatorInstance = createNavigatorInstance(navigatorWindow);
  // Lets a refreshed navigator detach the previous instance's window listeners.
  const abortController = new AbortController();
  navigatorCleanup = () => abortController.abort();
  const { element, ...elementApi } = createNavigatorElement({
    win: navigatorWindow,
    presentation,
    onNavigateToSlide,
    onNext,
    onResizePreview,
    isActive: navigatorInstance.isActive,
    close: closeNavigatorWindow,
  });
  navigatorApi = {
    ...elementApi,
    close: closeNavigatorWindow,
    isOpen: () => navigatorWindow !== null && !navigatorWindow.closed,
  };
  markNavigatorOpenForHotReload();

  navigatorWindow.document.title = presentation.title;
  navigatorWindow.document.body.replaceChildren(element);

  setupKeyEventListeners(
    presentation,
    element,
    shortcutState,
    {
      onNext: (skipIntermediateBuilds: boolean) => {
        if (navigatorInstance.isActive()) {
          onNext(skipIntermediateBuilds);
        }
      },
      onPrevious: (skipIntermediateBuilds: boolean) => {
        if (navigatorInstance.isActive()) {
          onPrevious(skipIntermediateBuilds);
        }
      },
      onRenderSlide: (slideIndex, buildIndex) => {
        if (navigatorInstance.isActive()) {
          onRenderSlide(slideIndex, buildIndex);
        }
      },
      onShowNavigator: () => {
        if (navigatorInstance.isActive()) {
          closeNavigatorWindow();
        }
      },
    },
    {
      keyEventTarget: navigatorWindow,
      signal: abortController.signal,
    },
  );

  navigatorWindow.addEventListener("resize", () => saveNavigatorWindowBounds(navigatorWindow), {
    signal: abortController.signal,
  });
  navigatorWindow.addEventListener(
    "beforeunload",
    () => {
      saveNavigatorWindowBounds(navigatorWindow);
      markNavigatorClosedForHotReload();
    },
    {
      signal: abortController.signal,
    },
  );

  navigatorWindow.addEventListener(
    "keyup",
    (event) => {
      if (!navigatorInstance.isActive()) {
        return;
      }

      if (event.key === "Escape" || (event.key === "`" && !hasModifierKey(event))) {
        closeNavigatorWindow();
      }
    },
    {
      signal: abortController.signal,
    },
  );

  return navigatorApi;
}

function closeNavigatorWindow(): void {
  saveNavigatorWindowBounds(navigatorWindow);
  markNavigatorClosedForHotReload();
  navigatorCleanup?.();
  navigatorWindow?.close();
  navigatorWindow = null;
  navigatorApi = null;
  navigatorCleanup = null;
}

function getNavigatorWindowFeatures(): string {
  const { width, height, left, top } = navigatorWindowBounds;
  return `width=${width},height=${height},left=${left},top=${top}`;
}

function saveNavigatorWindowBounds(win: Window | null): void {
  if (win === null || win.closed) {
    return;
  }

  navigatorWindowBounds = {
    width: win.outerWidth,
    height: win.outerHeight,
    left: win.screenX,
    top: win.screenY,
  };
}

// Creates a token that keeps callbacks from older navigator instances inert after a refresh.
function createNavigatorInstance(win: Window): { readonly isActive: () => boolean } {
  const instanceId =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`;
  const instanceWindow = win as Window & { [NAVIGATOR_INSTANCE_ID_KEY]?: string };
  instanceWindow[NAVIGATOR_INSTANCE_ID_KEY] = instanceId;

  return {
    isActive: () => !win.closed && instanceWindow[NAVIGATOR_INSTANCE_ID_KEY] === instanceId,
  };
}
