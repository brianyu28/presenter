import type { BrowserCanvasRenderer, Presentation } from "presenter";

import type { Runtime, RuntimeHost } from "../../runtime/runtime";
import { HitTester } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";

/** A presentation that has loaded. It's replaced each time that the presentation's page reloads. */
export interface Session {
  readonly runtime: Runtime;
  readonly renderer: BrowserCanvasRenderer;
  readonly presentation: Presentation;
  readonly hitTester: HitTester;
}

/** The longest that a reload can take, in milliseconds, which slow fonts and models add to */
const LOAD_TIMEOUT = 30_000;
/** How long a reload takes before it's worth saying that it's slow, or why it failed */
const SLOW_LOAD_TIME = 3000;
/** How often to check on a slow reload after that, in milliseconds */
const SLOW_LOAD_POLL_DELAY = 500;
/** Longest time to keep showing a picture of the slide after the page is ready. */
const SNAPSHOT_DELAY = 100;
/** How often to check whether the presentation has reloaded, in milliseconds */
const RELOAD_POLL_DELAY = 50;
/** How long a reload can take to start after files change, in milliseconds */
const RELOAD_START_TIMEOUT = 1500;

/**
 * The presentation's own page, which reloads each time that its code changes. While it does, a
 * picture of the slide is shown in its place.
 */
export class PresentationFrame implements RuntimeHost {
  readonly element = createElement("iframe", { title: "Presentation" });
  /** A picture of the slide, shown while the presentation reloads */
  readonly snapshot = createElement("canvas", { className: "snapshot", hidden: true });
  /** The presentation, or null while it loads or if it can't */
  session: Session | null = null;
  /** Why the presentation didn't load, if that's known */
  loadError: string | null = null;
  /** When the page in the frame started loading, which has the code from then */
  loadStartedAt = 0;
  private slowLoadTimeout = 0;
  /** Something that went wrong while loading, which only matters if the presentation never shows */
  private possibleError: string | null = null;
  /** A reload that should happen because of a change, which the session is from before */
  private expectedReload: Promise<boolean> | null = null;

  constructor(private readonly editor: Editor) {}

  start(): void {
    window.__presenterEditorHost = this;
    this.element.src = document.body.dataset["presentation"] ?? "/";
  }

  /** Whether the presentation has loaded and matches the code, as far as is known. */
  get isReady(): boolean {
    return this.session !== null && this.expectedReload === null;
  }

  /** Notes that files have changed, so that nothing uses the presentation until it reloads. */
  expectReload(): void {
    const reload = this.waitForReload();
    this.expectedReload = reload;
    void reload.then(() => {
      if (this.expectedReload === reload) {
        this.expectedReload = null;
      }
    });
  }

  /** Waits until the presentation can be used, and returns whether it can be. */
  async waitUntilReady(): Promise<boolean> {
    while (!this.isReady) {
      const didLoad = await (this.expectedReload ?? this.waitForReload());
      if (!didLoad) {
        return false;
      }
    }
    return true;
  }

  onLoad(_runtime: Runtime, window: Window): void {
    this.loadStartedAt = Date.now();
    this.session = null;
    this.loadError = null;
    this.possibleError = null;
    // Only errors that stop the presentation from starting need explaining
    window.addEventListener("error", ({ message }) => {
      if (this.session === null) {
        this.loadError = message;
        this.editor.onLoadError(message);
      }
    });
    // Presenting is asynchronous, so errors in drawing the first slide are rejections
    window.addEventListener("unhandledrejection", ({ reason }) => {
      // Exceptions from the browser itself are for things like fonts and sounds that didn't load
      if (reason instanceof (window as Window & typeof globalThis).DOMException) {
        return;
      }
      this.possibleError ??= String((reason as Partial<Error> | null)?.message ?? reason);
    });
    // Events from scripts that don't load aren't sent on to the window, only through it
    window.addEventListener(
      "error",
      ({ target }) => {
        if ((target as Partial<HTMLScriptElement> | null)?.type === "module") {
          this.possibleError ??= "Some of its code couldn’t be loaded.";
        }
      },
      true,
    );
  }

  onUnload(runtime: Runtime): void {
    // Anything that's saved as the page goes, like text that's being typed, waits for the new one
    if (this.expectedReload === null) {
      this.expectReload();
    }
    this.editor.onUnload();
    const canvas = runtime.renderer?.state.canvas;
    if (canvas && this.session !== null) {
      this.updateSnapshot(canvas);
      // Even a slight difference in size would make the slide look like it moves
      const { height, left, top, width } = canvas.getBoundingClientRect();
      Object.assign(this.snapshot.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      });
      this.snapshot.hidden = false;
    }
    this.session = null;

    this.checkSlowLoad(performance.now());
  }

  /**
   * Says that the presentation is still loading if it is after a while, and keeps checking for a
   * reason that it won't finish, since it's only broken if there is one or if it takes far too long.
   */
  private checkSlowLoad(startTime: number, isFirstCheck = true): void {
    window.clearTimeout(this.slowLoadTimeout);
    this.slowLoadTimeout = window.setTimeout(
      () => {
        const error = this.loadError ?? this.getBuildError() ?? this.possibleError;
        if (error === null && performance.now() - startTime < LOAD_TIMEOUT) {
          if (isFirstCheck) {
            this.editor.onSlowLoad();
          }
          this.checkSlowLoad(startTime, false);
          return;
        }
        this.loadError ??= error;
        if (this.editor.onLoadFailure()) {
          this.snapshot.hidden = true;
        }
      },
      isFirstCheck ? SLOW_LOAD_TIME : SLOW_LOAD_POLL_DELAY,
    );
  }

  onRender(runtime: Runtime): void {
    const { renderer } = runtime;
    if (renderer === null) {
      return;
    }
    if (this.session?.runtime !== runtime) {
      // Wait for the renderer to finish starting
      const { presentation } = renderer.props;
      const hitTester = new HitTester(runtime, renderer.state.canvas!.ownerDocument);
      const session = { runtime, renderer, presentation, hitTester };
      this.session = session;
      queueMicrotask(() => {
        if (this.session === session) {
          window.clearTimeout(this.slowLoadTimeout);
          try {
            this.editor.onReady(session);
          } finally {
            // Whatever went wrong, the presentation should still show, and edits should go on
            this.hideSnapshot(session);
          }
        }
      });
    } else if (!this.snapshot.hidden) {
      this.updateSnapshot(renderer.state.canvas!);
    }
  }

  private updateSnapshot(canvas: HTMLCanvasElement): void {
    this.snapshot.width = canvas.width;
    this.snapshot.height = canvas.height;
    this.snapshot.getContext("2d")?.drawImage(canvas, 0, 0);
  }

  /** Hides the picture of the slide once the page behind it has had time to appear on the screen. */
  private hideSnapshot(session: Session): void {
    const hide = () => {
      if (this.session === session) {
        this.snapshot.hidden = true;
      }
    };
    const page = session.renderer.state.canvas?.ownerDocument.defaultView;
    page?.requestAnimationFrame(() => page.requestAnimationFrame(hide));
    // Pages that are in the background don't have frames
    window.setTimeout(hide, SNAPSHOT_DELAY);
  }

  /** Waits for the presentation to load after its code changes, and returns whether it does. */
  async waitForReload(): Promise<boolean> {
    const startSession = this.session;
    const startBuildError = this.getBuildError();
    const startLoadError = this.loadError;
    const startTime = performance.now();
    while (performance.now() - startTime < LOAD_TIMEOUT) {
      await new Promise((resolve) => window.setTimeout(resolve, RELOAD_POLL_DELAY));
      const { loadError, session } = this;
      // An error from before the change only counts once the change has had time to fix it
      const hasStarted = performance.now() - startTime > RELOAD_START_TIMEOUT;
      const buildError = this.getBuildError();
      if (buildError !== null && (buildError !== startBuildError || hasStarted)) {
        return false;
      }
      if (session === null && loadError !== null && (loadError !== startLoadError || hasStarted)) {
        return false;
      }
      if (session !== null && session !== startSession) {
        return true;
      }
      // Changes to files that the presentation doesn't use don't reload it
      if (session !== null && hasStarted) {
        return true;
      }
    }
    return this.session !== null;
  }

  /** Returns the error that Vite shows on top of the presentation, if there is one. */
  getBuildError(): string | null {
    const overlay = this.element.contentDocument?.querySelector("vite-error-overlay");
    const message = overlay?.shadowRoot?.querySelector(".message-body")?.textContent;
    return message?.trim() || null;
  }
}
