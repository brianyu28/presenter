import { WebView, WebViewContext } from "../../../../objects/WebView";
import { SlideObject } from "../../../../types/SlideObject";
import { getRgbStringForColor } from "../../../../utils/color/getRgbStringForColor";
import { Affine } from "../../../../utils/layout/affine";
import { keepKeyboard } from "./keepKeyboard";

/** What web views can do to the presentation. */
export interface WebViewActions extends Pick<WebViewContext, "goTo" | "next" | "previous"> {
  /** Makes key presses go to the presentation. */
  readonly focus: () => void;
}

/** What says that web views in two frames are the same one. */
export interface WebViewIdentity {
  /** The object on the slide, which is the one that drew the web view if a computed object did */
  readonly source: SlideObject;
  /** Which of the web views that a computed object drew it is */
  readonly index: number;
  readonly key: string | null;
}

export interface BuildPosition {
  readonly slideIndex: number;
  readonly buildIndex: number;
}

type BuildListener = Parameters<WebViewContext["onBuild"]>[0];

/** Marks web views, so that taps on them don't change slides. */
export const WEB_VIEW_ATTRIBUTE = "data-presenter-web-view";

/** A web view's elements, which are kept for as long as it's on the slides that are shown. */
export class LiveWebView {
  readonly frame = document.createElement("div");
  private readonly root = document.createElement("div");
  private readonly page: HTMLIFrameElement | null = null;
  private url: string | null = null;

  private readonly lastPositions = new Map<BuildListener, BuildPosition | null>();
  private readonly keyboard: ReturnType<typeof keepKeyboard>;
  private cleanup: (() => void) | null = null;
  private isMounted = false;
  private isRemoved = false;

  constructor(
    private object: WebView,
    public identity: WebViewIdentity,
    public position: BuildPosition,
    private readonly actions: WebViewActions,
  ) {
    this.frame.setAttribute(WEB_VIEW_ATTRIBUTE, "");
    this.frame.style.cssText =
      "position: absolute; left: 0; top: 0; box-sizing: border-box; transform-origin: 0 0;";
    this.root.style.cssText = "position: relative; transform-origin: 0 0;";
    this.frame.append(this.root);

    if (object.url !== null) {
      this.page = document.createElement("iframe");
      this.page.style.cssText = "display: block; width: 100%; height: 100%; border: none;";
      this.showPage(object.url);
      this.root.append(this.page);
    }
    this.keyboard = keepKeyboard(this.root, {
      releasesPages: () => this.object.releaseKeyboard,
      onRelease: actions.focus,
    });
  }

  /** Whether this can show an object, since a page can't turn into other HTML. */
  canShow(object: WebView): boolean {
    return (this.page !== null) === (object.url !== null);
  }

  /** Moves the elements to where the object is now, and changes how they look to match it. */
  update(object: WebView, transform: Affine, opacity: number, order: number): void {
    this.object = object;
    const { height, overflow, scale, strokeColor, strokeWidth, width } = object;
    Object.assign(this.frame.style, {
      width: `${width}px`,
      height: `${height}px`,
      transform: `matrix(${transform.join(", ")})`,
      zIndex: String(order),
      // Its page can load while it's invisible, but it can't be clicked. It's hidden with the slide
      // while the screen is black.
      visibility: opacity > 0 ? "inherit" : "hidden",
      opacity: String(opacity),
      overflow,
      borderRadius: `${Math.max(0, object.cornerRadius)}px`,
      border:
        strokeWidth > 0 ? `${strokeWidth}px solid ${getRgbStringForColor(strokeColor)}` : "none",
      backgroundColor: getRgbStringForColor(object.backgroundColor),
      pointerEvents: object.pointerEvents,
    } satisfies Partial<CSSStyleDeclaration>);

    const borders = 2 * Math.max(0, strokeWidth);
    Object.assign(this.root.style, {
      width: `${Math.max(0, width - borders) / scale}px`,
      height: `${Math.max(0, height - borders) / scale}px`,
      transform: scale === 1 ? "none" : `scale(${scale})`,
    } satisfies Partial<CSSStyleDeclaration>);

    if (this.page !== null) {
      this.page.title = object.description ?? "Web page";
      if (object.url !== null) {
        this.showPage(object.url);
      }
    }
  }

  /** Makes key presses go to the presentation, if they were going to the web view. */
  releaseKeyboard(): void {
    this.keyboard.release();
  }

  hide(): void {
    this.frame.style.visibility = "hidden";
  }

  /** Makes the web view's HTML the first time that it's called. */
  mount(): void {
    if (this.isMounted || this.isRemoved) {
      return;
    }
    this.isMounted = true;
    if (this.page !== null || this.object.mount === null) {
      return;
    }
    try {
      this.cleanup = this.object.mount(this.root, this.createContext()) ?? null;
    } catch (error) {
      console.error("Could not make a WebView's content:", this.object, error);
    }
  }

  /** Tells the HTML about the build, if it changed. */
  notify(): void {
    for (const listener of [...this.lastPositions.keys()]) {
      this.callListener(listener);
    }
  }

  remove(): void {
    if (this.isRemoved) {
      return;
    }
    this.isRemoved = true;
    this.lastPositions.clear();
    try {
      this.cleanup?.();
    } catch (error) {
      console.error("Could not clean up a WebView:", this.object, error);
    }
    this.keyboard.destroy();
    this.frame.remove();
  }

  private createContext(): WebViewContext {
    const getPosition = () => this.position;
    return {
      get buildIndex() {
        return getPosition().buildIndex;
      },
      get slideIndex() {
        return getPosition().slideIndex;
      },
      onBuild: (listener) => {
        if (!this.isRemoved) {
          this.lastPositions.set(listener, null);
          this.callListener(listener);
        }
      },
      next: () => this.actions.next(),
      previous: () => this.actions.previous(),
      goTo: (slide, buildIndex) => this.actions.goTo(slide, buildIndex),
    };
  }

  private callListener(listener: BuildListener): void {
    const { buildIndex, slideIndex } = this.position;
    const last = this.lastPositions.get(listener);
    // Another listener can remove the web view
    if (last === undefined) {
      return;
    }
    if (last?.buildIndex === buildIndex && last.slideIndex === slideIndex) {
      return;
    }
    this.lastPositions.set(listener, { buildIndex, slideIndex });
    try {
      listener(buildIndex, slideIndex);
    } catch (error) {
      console.error("Could not tell a WebView about a build:", this.object, error);
    }
  }

  private showPage(url: string): void {
    // Setting the same address again would load the page again
    if (this.page !== null && url !== this.url) {
      this.url = url;
      this.page.src = url;
    }
  }
}
