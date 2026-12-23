import { invalidateDrawings } from "../../computed/drawingVersion";
import { resolveLiveConfig } from "../../live/client/LiveOptions";
import type { LiveOverlay } from "../../live/client/liveOverlay";
import type { LiveHost, LiveSession } from "../../live/client/LiveSession";
import { isLiveInput } from "../../live/inputs/LiveInput";
import { warnAboutInputSetup } from "../../live/inputs/warnAboutInputSetup";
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
import { getSlideTransition } from "../../utils/transition/getSlideTransition";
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
import { loadPresentationFonts } from "./utils/loadPresentationFonts";
import { loadPresentationImages } from "./utils/loadPresentationImages";
import { RenderObjectError } from "./utils/RenderObjectError";
import { resetCanvas } from "./utils/resetCanvas";
import { mountVariableControls } from "./utils/variables/mountVariableControls";
import { WebViewLayers } from "./utils/webViews/WebViewLayers";

/** Longest time to wait for images and fonts before starting a presentation, in milliseconds. */
const IMAGE_LOAD_TIMEOUT = 30_000;
const FONT_LOAD_TIMEOUT = 3_000;

/** How often screen readers hear about slides that change with live data, in milliseconds. */
const LIVE_DESCRIPTION_INTERVAL = 10_000;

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
  private liveDescriptionTimer: ReturnType<typeof setTimeout> | null = null;
  /** Images that weren't known about when the deck started, which are loaded when first drawn. */
  private readonly missingImages = new Set<string>();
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
    const { presentation, element } = this.props;

    this.destroy();
    this.abortController = new AbortController();
    const { signal } = this.abortController;

    this.hideCursor();
    warnAboutPresentation(presentation);

    const accessibleDescriptionElement = createAccessibleDescriptionElement(presentation.title);
    const canvas = createCanvasElement(presentation.size);

    // Objects that load late, like equations and 3D scenes added while editing, are drawn once ready
    for (const loader of getObjectLoaders(presentation)) {
      signal.addEventListener(
        "abort",
        loader.subscribe(() => this.redraw()),
      );
    }

    const [imageById] = await Promise.all([
      loadPresentationImages(getImageUrlById(presentation), {
        timeout: IMAGE_LOAD_TIMEOUT,
        // Computed objects can lay out differently once they can measure the image
        onLateImage: () => this.redraw(),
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
    document.fonts?.addEventListener("loadingdone", () => this.redraw(), { signal });
    signal.addEventListener(
      "abort",
      liveStore.subscribe(() => this.animateLiveChange()),
    );

    const isFullBody = isFullBodyPresentation(element);
    if (isFullBody && isNavigatorPage()) {
      this.state = {
        ...createBrowserCanvasRendererState(),
        imageById,
        webViews: this.createWebViews(null, null),
      };
      await this.presentNavigator(signal);
      return;
    }

    const container = createPresentationContainer(presentation, element, signal);
    const webViews = this.createWebViews(canvas, isFullBody ? null : container);
    this.state = {
      ...createBrowserCanvasRendererState(),
      accessibleDescriptionElement,
      imageById,
      canvas,
      container,
      webViews,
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
    mountVariableControls({
      container,
      onCommit: () => this.reloadAfterVariableChange(),
    });
    element.appendChild(container);
    webViews.attach(container);

    const canFullscreen = isFullscreenSupported();
    if (this.props.controls !== false) {
      this.controls = createControlStrip(container, {
        onPrevious: () => this.previous(),
        onNext: () => this.next(),
        onNavigator: showNavigator,
        onFullscreen: canFullscreen ? () => void toggleFullscreen(fullscreenElement) : null,
        onPresent: () => void this.presentOnTwoScreens(fullscreenElement),
        onHelp: () => this.help?.toggle(),
        onTakeOver: () => this.live?.takeOver(),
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

  private isJoinScreenShown(): boolean {
    return this.beforeJoinSlide !== null || (this.liveOverlay?.isJoinCodeShown ?? false);
  }

  /** Shows or hides the join screen, or the deck's own join slide, while the deck is live. */
  private setJoinScreen(shown: boolean): void {
    const { live, presentation } = this.props;
    if (this.liveOverlay === null || this.live === null || shown === this.isJoinScreenShown()) {
      return;
    }
    const options = typeof live === "object" ? (live.joinScreen ?? {}) : {};
    const slideIndex = options.slide ? presentation.slides.indexOf(options.slide) : -1;
    if (slideIndex !== -1) {
      if (this.beforeJoinSlide !== null) {
        const { slide, build } = this.beforeJoinSlide;
        this.renderSlide(slide, build);
      } else if (this.state.slideIndex !== slideIndex) {
        const { slideIndex: slide, buildIndex: build } = this.state;
        this.renderSlide(slideIndex, 0);
        this.beforeJoinSlide = { slide, build };
      }
    } else if (shown) {
      this.showJoinCode();
    } else {
      this.liveOverlay.hideJoinCode();
    }
    this.live.update();
    this.bridge?.update();
  }

  /** Shows the audience page's QR code over the slides, or hides it while there isn't a page. */
  private showJoinCode(): void {
    const { live } = this.props;
    const audienceUrl = this.live?.getStatus().audienceUrl ?? null;
    if (audienceUrl === null) {
      this.liveOverlay?.hideJoinCode();
    } else {
      this.liveOverlay?.showJoinCode(
        audienceUrl,
        typeof live === "object" ? live.joinScreen : undefined,
      );
    }
  }

  /** Makes the layers for web views, which can change slides like the keyboard does. */
  private createWebViews(
    canvas: HTMLCanvasElement | null,
    /** What listens for keys, or `null` if the whole page does */
    keyTarget: HTMLElement | null,
  ): WebViewLayers {
    const { presentation } = this.props;
    return new WebViewLayers(canvas, presentation, {
      focus: () => (keyTarget ?? window).focus({ preventScroll: true }),
      next: () => this.next(),
      previous: () => this.previous(),
      goTo: (slide, buildIndex = 0) => {
        const slideIndex =
          typeof slide === "number"
            ? slide
            : presentation.slides.findIndex(({ title }) => title === slide);
        const target = presentation.slides[slideIndex];
        if (target === undefined) {
          console.warn(`A WebView can't go to slide "${slide}", which isn't in the presentation.`);
          return;
        }
        this.renderSlide(slideIndex, Math.max(0, Math.min(buildIndex, target.animations.length)));
      },
    });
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
      isJoinScreenShown: () => this.isJoinScreenShown(),
      setJoinScreen: (shown) => this.setJoinScreen(shown),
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
      isReplaced: this.live?.isReplaced ?? false,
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
    if (this.liveDescriptionTimer !== null) {
      clearTimeout(this.liveDescriptionTimer);
      this.liveDescriptionTimer = null;
    }
    this.beforeJoinSlide = null;
    this.missingImages.clear();
    this.state.webViews?.destroy();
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

  /**
   * Shows a build of a slide, or how it looks `buildTime` milliseconds into the build. For build 0,
   * that's how far into the slide's transition from the slide before.
   */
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
    // The navigator and notes update right away when a transition starts, rather than at its end
    const isNewBuild = buildTime === null || didSlideIndexChange;
    if (didSlideIndexChange) {
      this.beforeJoinSlide = null;
    }
    this.state.slideIndex = slideIndex;
    this.state.buildIndex = buildIndex;

    // Store state in local storage
    if (isNewBuild) {
      storePresentationState({ title: presentation.title, slideIndex, buildIndex });
    }

    if (canvas === null) {
      return;
    }

    this.renderCanvas(canvas, slideIndex, buildIndex, buildTime, this.props.scale);

    if (isNewBuild) {
      this.updateDescription();
      this.bridge?.update();
      this.live?.update();
    }
    this.updateControls();
  }

  /** Describes the current build for screen readers. */
  private updateDescription(): void {
    const { accessibleDescriptionElement, buildIndex, slideIndex } = this.state;
    const slide = this.props.presentation.slides[slideIndex];
    if (accessibleDescriptionElement !== null && slide !== undefined) {
      const objectState = getObjectState({ slide, buildIndex, buildTime: null });
      updateAccessibleDescription(
        accessibleDescriptionElement,
        getAccessibleDescription(slide, objectState),
      );
    }
  }

  /** Redraws the current build once more can be drawn, e.g. after a font or image finishes loading. */
  private redraw(): void {
    invalidateDrawings();
    this.refresh();
  }

  /** Loads an image that's first needed while presenting, like one that a live value chose. */
  private loadMissingImage(path: string): void {
    if (this.missingImages.has(path)) {
      return;
    }
    this.missingImages.add(path);
    const { signal } = this.abortController;
    void loadPresentationImages({ [path]: path }).then((images) => {
      if (!signal.aborted) {
        Object.assign(this.state.imageById, images);
        this.redraw();
      }
    });
  }

  /** Redraws the current build, e.g. as live values change. */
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

    // Exports draw slides without presenting them, so they don't have web views
    const webViews = this.state.webViews ?? undefined;
    const isPresented = canvas === this.state.canvas;

    // Objects that can't be rendered, which are left out rather than losing the rest of the slide
    const skippedObjects = new Set<SlideObject>();
    let isDrawn = false;

    // An object that fails leaves the slide incomplete, so start over without it
    while (!isDrawn) {
      resetCanvas(canvas, canvasSize);
      if (isPresented) {
        webViews?.startFrame({ slideIndex, buildIndex });
      }
      try {
        drawSlide({
          ctx: {
            type: CanvasContextType.Browser,
            context,
            layerBudget: buildTime === null ? undefined : { remaining: MAX_ANIMATED_LAYERS },
          },
          presentation,
          slideIndex,
          buildIndex,
          buildTime,
          createPath2D,
          imageById: this.state.imageById,
          loadMissingImage: (path) => this.loadMissingImage(path),
          objectRenderers,
          resolution,
          scale,
          skippedObjects,
          webViews,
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
    if (isPresented) {
      webViews?.endFrame();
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
      this.showNextSlide(slideIndex + 1, skipIntermediateBuilds);
    } else {
      // At the end of the presentation, skip to the end of the slide
      this.renderSlide(slideIndex, currentSlide.animations.length);
    }
  }

  /** Advances to a slide, playing its transition, and its first build if it plays by itself. */
  private showNextSlide(slideIndex: number, skipAnimations: boolean): void {
    const { presentation } = this.props;
    const slide = presentation.slides[slideIndex];
    const transition = getSlideTransition(presentation, slideIndex);
    const firstAnimation = slide?.autoPlayFirstBuild ? slide.animations[0] : undefined;
    const playFirstBuild = () => {
      if (firstAnimation !== undefined) {
        this.playAnimation(slideIndex, 1, getSlideAnimationDuration(firstAnimation));
      }
    };

    if (skipAnimations) {
      this.renderSlide(slideIndex);
    } else if (transition !== null) {
      this.playAnimation(slideIndex, 0, transition.duration, playFirstBuild);
    } else {
      // Show the slide's starting state first, so that the navigator and notes update right away
      this.renderSlide(slideIndex);
      playFirstBuild();
    }
  }

  /** Plays the animation that leads to a build, or the transition that leads to a slide. */
  private playAnimation(
    slideIndex: number,
    buildIndex: number,
    duration: number,
    onEnd?: () => void,
  ): void {
    const startTime = performance.now();
    const animate = (currentTime: number) => {
      // A frame's timestamp can be slightly earlier than when the key was pressed
      const elapsed = Math.max(0, currentTime - startTime);

      if (elapsed < duration) {
        this.renderSlide(slideIndex, buildIndex, elapsed);
        this.state.currentAnimationId = requestAnimationFrame(animate);
      } else {
        this.renderSlide(slideIndex, buildIndex, null);
        onEnd?.();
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
    warnAboutInputSetup(presentation, config.inputs);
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
      onChange: () => {
        if (this.liveOverlay?.isJoinCodeShown) {
          this.showJoinCode();
        }
        this.updateControls();
        this.bridge?.update();
      },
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
            this.setJoinScreen(!this.isJoinScreenShown());
            return;
          case "Escape":
            this.help?.hide();
            if (this.liveOverlay?.isJoinCodeShown) {
              this.setJoinScreen(false);
            }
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
    // Screen readers read the whole description when it changes, so it doesn't change with every vote
    this.liveDescriptionTimer ??= setTimeout(() => {
      this.liveDescriptionTimer = null;
      if (this.state.currentAnimationId === null) {
        this.updateDescription();
      }
    }, LIVE_DESCRIPTION_INTERVAL);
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
      "This presentation has inputs for the audience, but isn't live, so nobody can answer them. " +
        "Set `live: true` on the renderer to go live.",
    );
  }
}
