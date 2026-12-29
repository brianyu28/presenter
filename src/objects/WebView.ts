import { LiveProps } from "../live/values/LiveValue";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { defined } from "../utils/core/defined";

/** How a web view's HTML follows the presentation, and controls it. */
export interface WebViewContext {
  /** The build that's showing, or that's playing now. 0 is before the first build. */
  readonly buildIndex: number;
  readonly slideIndex: number;

  /**
   * Calls a function with the build now, and whenever it changes. Going back or jumping skips the
   * builds between, so the function should work from the number that it's given.
   */
  onBuild(listener: (buildIndex: number, slideIndex: number) => void): void;

  /** Does what → and ← do. */
  next(): void;
  previous(): void;

  /** Shows a slide, by its title or index. */
  goTo(slide: string | number, buildIndex?: number): void;
}

/** Fills a web view's element, and can return a function that cleans up after it. */
export type WebViewMount = (root: HTMLElement, ctx: WebViewContext) => void | (() => void);

/** Whether a web view is in front of the canvas or behind it. */
export const WebViewLayer = {
  ABOVE: "above",
  BELOW: "below",
} as const;

export type WebViewLayer = (typeof WebViewLayer)[keyof typeof WebViewLayer];

/** Whether what's inside a web view can spill out of its box. */
export const WebViewOverflow = {
  HIDDEN: "hidden",
  VISIBLE: "visible",
} as const;

export type WebViewOverflow = (typeof WebViewOverflow)[keyof typeof WebViewOverflow];

/**
 * A box of live HTML: either a page, from its `src`, or HTML that's made by `mount`.
 *
 * It starts when its slide opens, even while it's invisible, and stops when the slide goes away. It
 * keeps running if the next slide has the same object, or one with the same `key`.
 */
export interface WebView extends SlideObject {
  readonly objectType: typeof ObjectType.WEB_VIEW;
  readonly anchor: Anchor;
  readonly backgroundColor: Color;
  readonly cornerRadius: number;
  readonly height: number;
  /**
   * Whether it's in front of everything on the canvas, or behind it. One that's `"below"` shows
   * through a hole in the canvas, which later objects are drawn over. The hole goes through the
   * slide's background too, so it's best for pages that aren't transparent.
   */
  readonly layer: WebViewLayer;
  /** Fills an element, whose size is in the slide's pixels. It's called when the slide opens. */
  readonly mount: WebViewMount | null;
  /** Whether what's inside can spill out of the box, like shadows. */
  readonly overflow: WebViewOverflow;
  readonly pointerEvents: string;
  /** An image to show in exports, the navigator and phone remotes, which can't show live HTML. */
  readonly poster: string | null;
  /**
   * Whether a page gives the keyboard back to the presentation when the pointer leaves it. Otherwise,
   * a page that was clicked keeps it until something outside it is clicked.
   */
  readonly releaseKeyboard: boolean;
  /** The path or URL of the page to show. */
  readonly src: string | null;
  readonly strokeColor: Color;
  /** The width of a border inside the box's edges. */
  readonly strokeWidth: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
  /**
   * How much to enlarge what's inside, like a browser's zoom, which leaves the box the same size.
   * `scale` enlarges the box and everything in it.
   */
  readonly zoom: number;
}

export function WebView(props: LiveProps<WebView> | null = null): WebView {
  return SlideObject({
    objectType: ObjectType.WEB_VIEW,
    anchor: DEFAULT_ANCHOR,
    backgroundColor: Color.TRANSPARENT,
    cornerRadius: 0,
    height: 1000,
    layer: WebViewLayer.ABOVE,
    mount: null,
    overflow: WebViewOverflow.HIDDEN,
    pointerEvents: "auto",
    poster: null,
    releaseKeyboard: false,
    src: null,
    strokeColor: DEFAULT_COLOR,
    strokeWidth: 0,
    width: 1000,
    x: 0,
    y: 0,
    zoom: 1,
    ...defined(props as Partial<WebView> | null),
  });
}
