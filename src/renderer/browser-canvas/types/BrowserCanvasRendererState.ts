import { ShortcutState } from "../../../types/ShortcutState";
import { WebViewLayers } from "../utils/webViews/WebViewLayers";
import { UnifiedImage } from "./UnifiedImage";

export interface BrowserCanvasRendererState {
  accessibleDescriptionElement: HTMLDivElement | null;
  canvas: HTMLCanvasElement | null;

  /** The element that contains everything the renderer adds to the page. */
  container: HTMLDivElement | null;

  /** Web content around the canvas, or `null` while it isn't being presented, like in exports. */
  webViews: WebViewLayers | null;

  /** The index of the currently displayed slide. */
  slideIndex: number;

  /** The index of the current build within the current slide.
   * If there are N animations on the slide, this will range from 0 to N inclusive.
   */
  buildIndex: number;

  /** The ID of the currently running animation, if any. */
  currentAnimationId: number | null;

  imageById: Record<string, UnifiedImage>;

  shortcutState: ShortcutState;
}

/** Creates a fresh state, so that renderers on the same page never share mutable values. */
export function createBrowserCanvasRendererState(): BrowserCanvasRendererState {
  return {
    accessibleDescriptionElement: null,
    canvas: null,
    container: null,
    webViews: null,
    slideIndex: 0,
    buildIndex: 0,
    currentAnimationId: null,
    imageById: {},
    shortcutState: {
      textCommand: null,
      previousPosition: null,
      shortcuts: {},
    },
  };
}
