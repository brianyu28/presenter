import { resolveLiveConfig } from "../../live/client/LiveOptions";
import type { LiveOverlay } from "../../live/client/liveOverlay";
import type { LiveHost, LiveSession } from "../../live/client/LiveSession";
import { isLiveInput } from "../../live/inputs/LiveInput";
import type { BuildPosition } from "../../live/protocol/channels";
import { liveStore } from "../../live/values/liveStore";
import { isLiveChangeRunning } from "../../live/values/resolveLiveValues";
import type { NavigatorView } from "../../navigator/app/startNavigator";
import { isNavigatorPage } from "../../navigator/link";
import { DeckHost, NavigatorBridge } from "../../navigator/NavigatorBridge";
import { openNavigatorWindow } from "../../navigator/openNavigatorWindow";
import { Presentation } from "../../types/Presentation";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getSlideAnimationDuration } from "../../utils/animate/getSlideAnimationDuration";
import { waitAtMost } from "../../utils/core/waitAtMost";
import { warnOnce } from "../../utils/core/warnOnce";
import { isInteractiveElement } from "../../utils/dom/isInteractiveElement";
import { createPresentationContainer } from "../../utils/presentation/createPresentationContainer";
import { getImageUrlById } from "../../utils/presentation/getImageUrlById";
import { getObjectState } from "../../utils/presentation/getObjectState";
import { isFullBodyPresentation } from "../../utils/presentation/isFullBodyPresentation";
import { getObjectLoaders, prepareObjects } from "../../utils/presentation/prepareObjects";
import { setupKeyEventListeners } from "../../utils/presentation/setupKeyEventListeners";
import { warnAboutPresentation } from "../../utils/presentation/warnAboutPresentation";
import { loadPresentationState } from "../../utils/storage/loadPresentationState";
import { storePresentationState } from "../../utils/storage/storePresentationState";
import { BrowserCanvasRendererProps } from "./types/BrowserCanvasRendererProps";
import {
  BrowserCanvasRendererState,
  createBrowserCanvasRendererState,
} from "./types/BrowserCanvasRendererState";
import { CanvasContextType } from "./types/UnifiedCanvasContext";
import {
  createAccessibleDescriptionElement,
  getAccessibleDescription,
  updateAccessibleDescription,
} from "./utils/accessibility/accessibleDescription";
import { ControlStrip, createControlStrip } from "./utils/controls/createControlStrip";
import { createShortcutHelp, ShortcutHelp } from "./utils/controls/createShortcutHelp";
import {
  fullscreenOnOtherScreen,
  getFullscreenElement,
  hasExtendedScreen,
  isFullscreenSupported,
  keepScreenOnWhileFullscreen,
  toggleFullscreen,
} from "./utils/controls/fullscreen";
import { setupTouchNavigation } from "./utils/controls/setupTouchNavigation";
import { createCanvasElement } from "./utils/createCanvasElement";
import { createPath2D } from "./utils/createPath2D";
import { DEFAULT_OBJECT_RENDERERS } from "./utils/defaultObjectRenderers";
import { drawSlide } from "./utils/drawSlide";
import { createExtrasElement } from "./utils/extras/createExtrasElement";
import { mountWebExtra } from "./utils/extras/mountWebExtra";
import { loadPresentationFonts } from "./utils/loadPresentationFonts";
import { loadPresentationImages } from "./utils/loadPresentationImages";
import { RenderObjectError } from "./utils/RenderObjectError";
import { resetCanvas } from "./utils/resetCanvas";
import { mountVariableControls } from "./utils/variables/mountVariableControls";

/** Longest time to wait for images and fonts before starting a presentation, in milliseconds. */
const IMAGE_LOAD_TIMEOUT = 30_000;
const FONT_LOAD_TIMEOUT = 3_000;

/**
 * Most separate layers to draw in each frame of an animation, for objects that fade as a whole.
 * Beyond this, the parts of an object fade separately instead, to keep animations smooth.
 */
const MAX_ANIMATED_LAYERS = 8;

export class BrowserCanvasRenderer {
  props: BrowserCanvasRendererProps;
  state: BrowserCanvasRendererState;

  /** Objects that have thrown while rendering, tracked to avoid logging an error every frame. */
  private readonly failedObjects = new WeakSet<SlideObject>();

  /** The deck's live talk, once it has connected to a relay. */
  private live: LiveSession | null = null;
  private liveOverlay: LiveOverlay | null = null;
  private liveFrameId: number | null = null;
  /** Where the deck was before Q went to its join slide, to go back to. */
  private beforeJoinSlide: BuildPosition | null = null;

  /** The deck's side of its navigator windows, for decks that fill their page. */
  private bridge: NavigatorBridge | null = null;
  /** The navigator, when this page is one. */
  private navigatorView: NavigatorView | null = null;
  private controls: ControlStrip | null = null;
  private help: ShortcutHelp | null = null;

  /** Removes the current presentation's event listeners when aborted. */
  private abortController = new AbortController();

  constructor(props: Partial<BrowserCanvasRendererProps>) {
    const { objectRenderers, scale = 1, ...rest } = props;
    this.props = {
      presentation: Presentation(),
      element: document.body,
      objectRenderers: {
        ...DEFAULT_OBJECT_RENDERERS,
        ...objectRenderers,
      },
      cacheDurationMinutes: 15,
      scale: getValidScale(scale),
      ...rest,
    };
    this.state = createBrowserCanvasRendererState();
  }

  /** Starts the presentation, or restarts it if it has already started. */
  async present(): Promise<void> {
    const { presentation, element, scale } = this.props;

    this.destroy();
    this.abortController = new AbortController();
    const { signal } = this.abortController;

    this.hideCursor();
    warnAboutPresentation(presentation);

    const accessibleDescriptionElement = createAccessibleDescriptionElement(presentation.title);
    const canvas = createCanvasElement(presentation.size);
    const extrasContainer = createExtrasElement(presentation.size);
    extrasContainer.style.transformOrigin = "center center";
    extrasContainer.style.transform = `scale(${scale})`;

    // Objects that load late, like equations and 3D scenes added while editing, are drawn once ready
    for (const loader of getObjectLoaders(presentation)) {
      signal.addEventListener(
        "abort",
        loader.subscribe(() => this.refresh()),
      );
    }

    const [imageById] = await Promise.all([
      loadPresentationImages(getImageUrlById(presentation), {
        timeout: IMAGE_LOAD_TIMEOUT,
        onLateImage: () => this.refresh(),
      }),
      waitAtMost(
        prepareObjects(presentation).catch((error) => console.error(error)),
        IMAGE_LOAD_TIMEOUT,
      ),
      waitAtMost(
        loadPresentationFonts(presentation).catch((error) =>
          console.warn("Could not load fonts before starting:", error),
        ),
        FONT_LOAD_TIMEOUT,
      ),
    ]);

    // The presentation may have been destroyed or restarted while loading
    if (signal.aborted) {
      return;
    }

    // Redraw text once its font is available, and while live values animate to new data
    document.fonts?.addEventListener("loadingdone", () => this.refresh(), { signal });
    signal.addEventListener(
      "abort",
      liveStore.subscribe(() => this.animateLiveChange()),
    );

    const isFullBody = isFullBodyPresentation(element);
    if (isFullBody && isNavigatorPage()) {
      this.state = { ...createBrowserCanvasRendererState(), imageById };
      await this.presentNavigator(signal);
      return;
    }

    const container = createPresentationContainer(presentation, element, signal);
    this.state = {
      ...createBrowserCanvasRendererState(),
      accessibleDescriptionElement,
      imageById,
      canvas,
      container,
      extrasContainer,
    };

    const renderSlideFromShortcut = (slideIndex: number | null, buildIndex: number) => {
      // Remember this slide/build so that a shortcut can go back to it
      this.state.shortcutState.previousPosition = {
        slideIndex: this.state.slideIndex,
        buildIndex: this.state.buildIndex,
      };

      this.renderSlide(slideIndex ?? this.state.slideIndex, buildIndex);
    };

    const showNavigator = isFullBody ? () => openNavigatorWindow(presentation) : null;
    const fullscreenElement = isFullBody ? document.documentElement : container;

    setupKeyEventListeners(
      presentation,
      container,
      this.state.shortcutState,
      {
        onNext: (skipIntermediateBuilds: boolean) => {
          this.controls?.hide();
          this.next(skipIntermediateBuilds);
        },
        onPrevious: (skipIntermediateBuilds: boolean) => {
          this.controls?.hide();
          this.previous(skipIntermediateBuilds);
        },
        onRenderSlide: renderSlideFromShortcut,
        onShowNavigator: () => showNavigator?.(),
      },
      {
        focusOnPointerDown: !isFullBody,
        keyEventTarget: isFullBody ? window : container,
        signal,
      },
    );

    element.addEventListener(
      "mousemove",
      () => {
        element.style.cursor = "auto";
        this.controls?.show();
      },
      { signal },
    );
    setupTouchNavigation(
      container,
      {
        onNext: () => this.next(),
        onPrevious: () => this.previous(),
        onTouch: () => this.controls?.show(),
      },
      signal,
    );

    element.replaceChildren();
    container.appendChild(accessibleDescriptionElement);
    container.appendChild(canvas);
    container.appendChild(extrasContainer);
    mountVariableControls({
      container,
      onCommit: () => this.reloadAfterVariableChange(),
    });
    element.appendChild(container);

    const canFullscreen = isFullscreenSupported();
    if (this.props.controls !== false) {
      this.controls = createControlStrip(container, {
        onPrevious: () => this.previous(),
        onNext: () => this.next(),
        onNavigator: showNavigator,
        onFullscreen: canFullscreen ? () => void toggleFullscreen(fullscreenElement) : null,
        onPresent: () => void this.presentOnTwoScreens(fullscreenElement),
        onHelp: () => this.help?.toggle(),
      });
      const updateControls = () => this.updateControls();
      for (const type of ["fullscreenchange", "webkitfullscreenchange"]) {
        document.addEventListener(type, updateControls, { signal });
      }
      // Screens change when a projector is plugged in, which changes whether the deck can present
      (window.screen as Screen & Partial<EventTarget>).addEventListener?.(
        "change",
        updateControls,
        {
          signal,
        },
      );
    }
    this.help = createShortcutHelp(container, {
      hasNavigator: isFullBody,
      isLive: () => this.live !== null,
      shortcutKeys: Object.keys(this.state.shortcutState.shortcuts),
    });
    keepScreenOnWhileFullscreen(signal);
    if (isFullBody) {
      this.bridge = new NavigatorBridge(this.createDeckHost());
    }

    this.setupKeys(isFullBody ? window : container, fullscreenElement, signal);
    void this.startLive(signal);

    const loadedState = loadPresentationState(presentation, this.props.cacheDurationMinutes);
    if (loadedState !== null) {
      this.renderSlide(loadedState.slideIndex, loadedState.buildIndex);
    } else {
      this.renderSlide(0);
    }
  }

  /** Shows this page as the deck's navigator, which controls the deck in another window. */
  private async presentNavigator(signal: AbortSignal): Promise<void> {
    const { presentation, element } = this.props;
    const { startNavigator } = await import("../../navigator/app/startNavigator");
    if (signal.aborted) {
      return;
    }
    element.replaceChildren();
    element.style.cursor = "";
    this.navigatorView = startNavigator({
      presentation,
      shortcutState: this.state.shortcutState,
      draw: (canvas, position) => this.drawPreview(canvas, position),
    });
  }

  /** Draws a build into a preview at the size it's shown, or the end of the deck for `null`. */
  private drawPreview(canvas: HTMLCanvasElement, position: BuildPosition | null): void {
    const pixelWidth = Math.round(canvas.clientWidth * (window.devicePixelRatio || 1));
    if (pixelWidth === 0) {
      return;
    }
    const { size } = this.props.presentation;
    if (position === null) {
      canvas.width = pixelWidth;
      canvas.height = Math.round((pixelWidth * size.height) / size.width);
      const context = canvas.getContext("2d");
      if (context !== null) {
        context.fillStyle = "#000000";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }
    const resolution = Math.min(1, pixelWidth / size.width);
    this.renderCanvas(canvas, position.slide, position.build, null, 1, resolution);
  }

  /** Shows the join screen, or the deck's own join slide, while the deck is live. */
  private toggleJoinScreen(): void {
    const { live, presentation } = this.props;
    if (this.liveOverlay === null || this.live === null) {
      return;
    }
    const options = typeof live === "object" ? (live.joinScreen ?? {}) : {};
    const slideIndex = options.slide ? presentation.slides.indexOf(options.slide) : -1;
    if (slideIndex === -1) {
      this.liveOverlay.toggleJoinCode(this.live.getStatus().audienceUrl, options);
      return;
    }
    if (this.state.slideIndex === slideIndex && this.beforeJoinSlide !== null) {
      const { slide, build } = this.beforeJoinSlide;
      this.beforeJoinSlide = null;
      this.renderSlide(slide, build);
    } else {
      this.beforeJoinSlide = { slide: this.state.slideIndex, build: this.state.buildIndex };
      this.renderSlide(slideIndex, 0);
    }
  }

  /** Commands from a navigator or phone remote, and what they need to know about the deck. */
  private createDeckHost(): DeckHost {
    const { presentation } = this.props;
    return {
      presentation,
      position: () => ({ slide: this.state.slideIndex, build: this.state.buildIndex }),
      next: (position) => {
        const next = this.getNextSlideBuild(position.slide, position.build);
        return next.slideIndex === null ? null : { slide: next.slideIndex, build: next.buildIndex };
      },
      goNext: (skipBuilds) => this.next(skipBuilds),
      goPrevious: (skipBuilds) => this.previous(skipBuilds),
      goTo: ({ slide, build }) => {
        const target = presentation.slides[slide];
        if (target !== undefined) {
          this.renderSlide(slide, Math.max(0, Math.min(build, target.animations.length)));
        }
      },
      inputsAt: ({ slide, build }) => {
        const target = presentation.slides[slide];
        if (target === undefined) {
          return [];
        }
        const objectState = getObjectState({ slide: target, buildIndex: build, buildTime: null });
        return Array.from(objectState.values()).filter(isLiveInput);
      },
    };
  }

  /** Puts the deck full screen on the other screen and the navigator on this one, if it can. */
  private async presentOnTwoScreens(fullscreenElement: Element): Promise<void> {
    const bounds = await fullscreenOnOtherScreen(fullscreenElement);
    if (bounds === null) {
      await toggleFullscreen(fullscreenElement);
    }
    if (isFullBodyPresentation(this.props.element)) {
      openNavigatorWindow(this.props.presentation, bounds);
    }
  }

  private updateControls(): void {
    const { slideIndex } = this.state;
    this.controls?.update({
      slide: slideIndex,
      slideCount: this.props.presentation.slides.length,
      hasPrevious: this.hasPrevious(),
      hasNext: this.hasNext(),
      isFullscreen: getFullscreenElement() !== null,
      canPresent: hasExtendedScreen(),
    });
  }

  /**
   * Stops the presentation and removes it from the page, along with its event listeners. Call
   * `present` to start it again.
   */
  destroy(): void {
    this.cancelAnimation();
    this.abortController.abort();
    this.live?.close();
    this.live = null;
    this.liveOverlay?.destroy();
    this.liveOverlay = null;
    this.bridge?.close();
    this.bridge = null;
    this.navigatorView?.destroy();
    this.navigatorView = null;
    this.controls?.destroy();
    this.controls = null;
    this.help?.destroy();
    this.help = null;
    if (this.liveFrameId !== null) {
      cancelAnimationFrame(this.liveFrameId);
      this.liveFrameId = null;
    }
    this.unmountExtras();
    this.state.container?.remove();
    this.state = createBrowserCanvasRendererState();
    this.props.element.style.cursor = "";
  }

  private reloadAfterVariableChange(): void {
    const { presentation } = this.props;

    this.cancelAnimation();
    storePresentationState({
      title: presentation.title,
      slideIndex: this.state.slideIndex,
      buildIndex: this.state.buildIndex,
    });
    window.location.reload();
  }

  renderSlide(slideIndex: number, buildIndex: number = 0, buildTime: number | null = null): void {
    const { presentation } = this.props;
    const { canvas } = this.state;

    const slide = presentation.slides[slideIndex];
    if (slide === undefined) {
      return;
    }

    // Jumping to a build replaces any animation that's still running
    if (buildTime === null) {
      this.cancelAnimation();
    }

    const didSlideIndexChange = this.state.slideIndex !== slideIndex;
    this.state.slideIndex = slideIndex;
    this.state.buildIndex = buildIndex;

    // Store state in local storage
    if (buildTime === null) {
      storePresentationState({ title: presentation.title, slideIndex, buildIndex });
    }

    if (canvas === null) {
      return;
    }

    // Handle mounting/unmounting web extras when slide index changes.
    // Also handle it if there are no mounted extras but the slide has extras to mount
    // (e.g. on a presentation's first slide, where slide index will have stayed 0).
    if (
      didSlideIndexChange ||
      (this.state.mountedExtrasCleanups.length === 0 && slide.extras.length > 0)
    ) {
      this.unmountExtras();

      // Mount new extras
      for (const extra of slide.extras) {
        const cleanup = mountWebExtra(this.state.extrasContainer, extra);
        if (cleanup !== null) {
          this.state.mountedExtrasCleanups.push(cleanup);
        }
      }
    }

    this.renderCanvas(canvas, slideIndex, buildIndex, buildTime, this.props.scale);

    if (buildTime === null) {
      if (this.state.accessibleDescriptionElement !== null) {
        const objectState = getObjectState({ slide, buildIndex, buildTime });
        updateAccessibleDescription(
          this.state.accessibleDescriptionElement,
          getAccessibleDescription(slide, objectState),
        );
      }
      this.bridge?.update();
      this.live?.update();
    }
    this.updateControls();
  }

  /** Redraws the current build, e.g. after an image or font finishes loading. */
  private refresh(): void {
    const { buildIndex, canvas, currentAnimationId, slideIndex } = this.state;

    if (this.navigatorView !== null) {
      this.navigatorView.redraw();
      return;
    }

    // A running animation will redraw on its next frame
    if (canvas === null || currentAnimationId !== null) {
      return;
    }

    this.renderCanvas(canvas, slideIndex, buildIndex, null, this.props.scale);
  }

  private unmountExtras(): void {
    for (const cleanup of this.state.mountedExtrasCleanups) {
      cleanup();
    }
    this.state.mountedExtrasCleanups = [];
  }

  private cancelAnimation(): void {
    if (this.state.currentAnimationId !== null) {
      cancelAnimationFrame(this.state.currentAnimationId);
      this.state.currentAnimationId = null;
    }
  }

  renderCanvas(
    canvas: HTMLCanvasElement,
    slideIndex: number,
    buildIndex: number = 0,
    buildTime: number | null = null,
    scale: number = 1,
    /** Canvas pixels per slide pixel, e.g. 0.5 to draw at half the presentation's size */
    resolution: number = 1,
  ): void {
    const { objectRenderers, presentation } = this.props;
    const { size } = presentation;
    const canvasSize = Size({
      width: Math.round(size.width * resolution),
      height: Math.round(size.height * resolution),
    });

    const context = canvas.getContext("2d");
    if (context === null) {
      return;
    }

    const slide = presentation.slides[slideIndex];
    if (slide === undefined) {
      resetCanvas(canvas, canvasSize);
      return;
    }

    // Objects that can't be rendered, which are left out rather than losing the rest of the slide
    const skippedObjects = new Set<SlideObject>();
    let isDrawn = false;

    // An object that fails leaves the slide incomplete, so start over without it
    while (!isDrawn) {
      resetCanvas(canvas, canvasSize);
      try {
        drawSlide({
          ctx: {
            type: CanvasContextType.Browser,
            context,
            layerBudget: buildTime === null ? undefined : { remaining: MAX_ANIMATED_LAYERS },
          },
          presentation,
          slide,
          buildIndex,
          buildTime,
          createPath2D,
          imageById: this.state.imageById,
          objectRenderers,
          resolution,
          scale,
          skippedObjects,
        });
        isDrawn = true;
      } catch (error) {
        if (!(error instanceof RenderObjectError)) {
          throw error;
        }
        skippedObjects.add(error.object);
        if (!this.failedObjects.has(error.object)) {
          this.failedObjects.add(error.object);
          console.error(error.message, error.object, error.cause);
        }
      }
    }
  }

  getNextSlideBuild(
    slideIndex: number,
    buildIndex: number,
  ): { slideIndex: number | null; buildIndex: number } {
    const { presentation } = this.props;
    const currentSlide = presentation.slides[slideIndex];
    if (currentSlide === undefined) {
      return { slideIndex, buildIndex };
    }
    if (buildIndex < currentSlide.animations.length) {
      return { slideIndex, buildIndex: buildIndex + 1 };
    }
    if (slideIndex + 1 < presentation.slides.length) {
      const nextSlide = presentation.slides[slideIndex + 1];
      const isAutoPlayed = nextSlide?.autoPlayFirstBuild && nextSlide.animations.length > 0;
      return { slideIndex: slideIndex + 1, buildIndex: isAutoPlayed ? 1 : 0 };
    }
    return { slideIndex: null, buildIndex: 0 };
  }

  renderEndCanvas(canvas: HTMLCanvasElement): void {
    const { presentation } = this.props;
    canvas.width = presentation.size.width;
    canvas.height = presentation.size.height;

    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      return;
    }

    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  next(skipIntermediateBuilds: boolean = false) {
    const { presentation } = this.props;
    const { slideIndex, buildIndex } = this.state;

    this.hideCursor();
    this.cancelAnimation();

    const currentSlide = presentation.slides[slideIndex];
    if (currentSlide === undefined) {
      return;
    }

    const nextAnimation = currentSlide.animations[buildIndex];
    if (nextAnimation !== undefined && !skipIntermediateBuilds) {
      this.playAnimation(slideIndex, buildIndex + 1, getSlideAnimationDuration(nextAnimation));
    } else if (slideIndex + 1 < presentation.slides.length) {
      // Show the slide's starting state first, so that the navigator and notes update right away
      this.renderSlide(slideIndex + 1);

      const nextSlide = presentation.slides[slideIndex + 1];
      const firstAnimation = nextSlide?.animations[0];
      if (
        nextSlide?.autoPlayFirstBuild &&
        firstAnimation !== undefined &&
        !skipIntermediateBuilds
      ) {
        this.playAnimation(slideIndex + 1, 1, getSlideAnimationDuration(firstAnimation));
      }
    } else {
      // At the end of the presentation, skip to the end of the slide
      this.renderSlide(slideIndex, currentSlide.animations.length);
    }
  }

  /** Plays the animation that leads to a build. */
  private playAnimation(slideIndex: number, buildIndex: number, duration: number): void {
    const startTime = performance.now();
    const animate = (currentTime: number) => {
      // A frame's timestamp can be slightly earlier than when the key was pressed
      const elapsed = Math.max(0, currentTime - startTime);

      if (elapsed < duration) {
        this.renderSlide(slideIndex, buildIndex, elapsed);
        this.state.currentAnimationId = requestAnimationFrame(animate);
      } else {
        this.renderSlide(slideIndex, buildIndex, null);
      }
    };

    // Start now, so that pressing a key again before the next frame moves on from this build
    animate(startTime);
  }

  previous(skipIntermediateBuilds: boolean = false) {
    const { slideIndex, buildIndex } = this.state;

    this.hideCursor();
    this.cancelAnimation();

    if (buildIndex > 0) {
      if (skipIntermediateBuilds) {
        this.renderSlide(slideIndex, 0);
      } else {
        this.renderSlide(slideIndex, buildIndex - 1);
      }
    } else if (slideIndex > 0) {
      const previousSlide = this.props.presentation.slides[slideIndex - 1];
      const buildIndex = skipIntermediateBuilds ? 0 : (previousSlide?.animations.length ?? 0);

      this.renderSlide(slideIndex - 1, buildIndex);
    } else {
      this.renderSlide(0, 0);
    }
  }

  hasNext(): boolean {
    const { slideIndex, buildIndex } = this.state;
    const isOnSlide = this.props.presentation.slides[slideIndex] !== undefined;
    return isOnSlide && this.getNextSlideBuild(slideIndex, buildIndex).slideIndex !== null;
  }

  hasPrevious(): boolean {
    const { slideIndex, buildIndex } = this.state;
    return buildIndex > 0 || slideIndex > 0;
  }

  hideCursor(): void {
    this.props.element.style.cursor = "none";
  }

  /** Connects the deck to its relay, if it has one, loading the code for live talks only then. */
  private async startLive(signal: AbortSignal): Promise<void> {
    const { presentation, live } = this.props;
    if (live === undefined) {
      warnAboutInputs(presentation);
      return;
    }
    const config = await resolveLiveConfig(live, presentation.title);
    if (config === null || signal.aborted) {
      return;
    }
    const { LiveSession, createLiveOverlay } = await import("../../live/client/startLive");
    const { container } = this.state;
    if (signal.aborted || container === null) {
      return;
    }

    const overlay = createLiveOverlay(container);
    const host: LiveHost = {
      ...this.createDeckHost(),
      renderImage: ({ slide, build }, width) => {
        const canvas = document.createElement("canvas");
        this.renderCanvas(canvas, slide, build, null, 1, width / presentation.size.width);
        try {
          return canvas.toDataURL("image/jpeg", 0.8);
        } catch {
          return null;
        }
      },
      onChange: () => this.bridge?.update(),
      showReaction: (emoji) => overlay.showReaction(emoji),
      showPointer: (pointer) => overlay.showPointer(pointer),
      onRelayMessage: (message) => this.bridge?.forward(message),
    };

    const session = new LiveSession(host, config);
    this.live = session;
    this.liveOverlay = overlay;
    this.bridge?.setLive(session);
  }

  /**
   * Keys beyond changing slides: `?` lists the shortcuts, F goes full screen, and Q shows the
   * audience page's QR code over the slides, for joining a live talk.
   */
  private setupKeys(
    target: HTMLElement | Window,
    fullscreenElement: Element,
    signal: AbortSignal,
  ): void {
    target.addEventListener(
      "keyup",
      (event) => {
        const keyEvent = event as KeyboardEvent;
        if (
          isInteractiveElement(keyEvent.target) ||
          keyEvent.ctrlKey ||
          keyEvent.metaKey ||
          keyEvent.altKey ||
          this.state.shortcutState.textCommand !== null
        ) {
          return;
        }
        switch (keyEvent.key) {
          case "f":
          case "F":
            if (isFullscreenSupported()) {
              void toggleFullscreen(fullscreenElement);
            }
            return;
          case "q":
          case "Q":
            this.toggleJoinScreen();
            return;
          case "Escape":
            this.help?.hide();
            this.liveOverlay?.hideJoinCode();
            return;
          default:
            return;
        }
      },
      { signal },
    );
    // Shift is often let go before the key, so `?` is only certain when the key goes down
    target.addEventListener(
      "keydown",
      (event) => {
        const keyEvent = event as KeyboardEvent;
        if (keyEvent.key === "?" && !keyEvent.repeat && !isInteractiveElement(keyEvent.target)) {
          this.help?.toggle();
        }
      },
      { signal },
    );
  }

  /** Redraws while live values animate to new data. */
  private animateLiveChange(): void {
    if (this.liveFrameId !== null) {
      return;
    }
    const frame = () => {
      this.liveFrameId = null;
      this.refresh();
      if (isLiveChangeRunning()) {
        this.liveFrameId = requestAnimationFrame(frame);
      }
    };
    this.liveFrameId = requestAnimationFrame(frame);
  }
}

function getValidScale(scale: number): number {
  if (scale <= 0 || scale > 1) {
    console.warn(
      `BrowserCanvasRenderer scale must be positive and no greater than 1. Received ${scale}; using 1 instead.`,
    );
    return 1;
  }

  return scale;
}

/** Points out that a deck's inputs can't be answered, since the deck isn't live. */
function warnAboutInputs(presentation: Presentation): void {
  const hasInputs = presentation.slides.some((slide) => slide.objects.some(isLiveInput));
  if (hasInputs) {
    warnOnce(
      "This deck has inputs for the audience, but isn't live, so nobody can answer them. Set " +
        "`live: true` on the renderer to go live.",
    );
  }
}
