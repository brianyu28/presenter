import { shouldRestoreNavigatorAfterHotReload } from "../../navigator/navigatorHotReload";
import { NavigatorApi, openNavigator } from "../../navigator/openNavigator";
import { Presentation } from "../../types/Presentation";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getSlideAnimationDuration } from "../../utils/animate/getSlideAnimationDuration";
import { waitAtMost } from "../../utils/core/waitAtMost";
import { createPresentationContainer } from "../../utils/presentation/createPresentationContainer";
import { getImageUrlById } from "../../utils/presentation/getImageUrlById";
import { getObjectState } from "../../utils/presentation/getObjectState";
import { isFullBodyPresentation } from "../../utils/presentation/isFullBodyPresentation";
import {
  getEquationTypesetters,
  prepareEquations,
} from "../../utils/presentation/prepareEquations";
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
  navigator: NavigatorApi | null = null;

  /** Objects that have thrown while rendering, tracked to avoid logging an error every frame. */
  private readonly failedObjects = new WeakSet<SlideObject>();
  private readonly previewCanvas = document.createElement("canvas");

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

    // Equations that are typeset late, or while editing, are drawn once they're ready
    for (const typesetter of getEquationTypesetters(presentation)) {
      signal.addEventListener(
        "abort",
        typesetter.subscribe(() => this.refresh()),
      );
    }

    const [imageById] = await Promise.all([
      loadPresentationImages(getImageUrlById(presentation), {
        timeout: IMAGE_LOAD_TIMEOUT,
        onLateImage: () => this.refresh(),
      }),
      waitAtMost(
        prepareEquations(presentation).catch((error) => console.error(error)),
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

    const container = createPresentationContainer(presentation, element, signal);
    this.state = {
      ...createBrowserCanvasRendererState(),
      accessibleDescriptionElement,
      imageById,
      canvas,
      container,
      extrasContainer,
    };

    const isFullBody = isFullBodyPresentation(element);
    const renderSlideFromShortcut = (slideIndex: number | null, buildIndex: number) => {
      // Remember this slide/build so that a shortcut can go back to it
      this.state.shortcutState.previousPosition = {
        slideIndex: this.state.slideIndex,
        buildIndex: this.state.buildIndex,
      };

      this.renderSlide(slideIndex ?? this.state.slideIndex, buildIndex);
    };

    const showNavigator = (forceRefresh: boolean = false) => {
      if (!isFullBody) {
        return;
      }

      this.navigator = openNavigator({
        presentation,
        shortcutState: this.state.shortcutState,
        onNavigateToSlide: (slideIndex) => this.renderSlide(slideIndex),
        onRenderSlide: renderSlideFromShortcut,
        onNext: (skipIntermediateBuilds) => this.next(skipIntermediateBuilds),
        onPrevious: (skipIntermediateBuilds) => this.previous(skipIntermediateBuilds),
        onResizePreview: () => this.updateNavigatorPreviews(),
        forceRefresh,
      });
      this.updateNavigator();
    };

    setupKeyEventListeners(
      presentation,
      container,
      this.state.shortcutState,
      {
        onNext: (skipIntermediateBuilds: boolean) => this.next(skipIntermediateBuilds),
        onPrevious: (skipIntermediateBuilds: boolean) => this.previous(skipIntermediateBuilds),
        onRenderSlide: renderSlideFromShortcut,
        onShowNavigator: () => showNavigator(),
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
      },
      { signal },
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

    const loadedState = loadPresentationState(presentation, this.props.cacheDurationMinutes);
    if (loadedState !== null) {
      this.renderSlide(loadedState.slideIndex, loadedState.buildIndex);
    } else {
      this.renderSlide(0);
    }

    // Redraw text once its font is available, for any fonts that weren't loaded before starting
    document.fonts?.addEventListener("loadingdone", () => this.refresh(), { signal });

    if (shouldRestoreNavigatorAfterHotReload()) {
      showNavigator(true);
    }
  }

  /**
   * Stops the presentation and removes it from the page, along with its event listeners. Call
   * `present` to start it again.
   */
  destroy(): void {
    this.cancelAnimation();
    this.abortController.abort();
    this.unmountExtras();
    this.navigator?.close();
    this.navigator = null;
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
      this.updateNavigator();
    }
  }

  /** Redraws the current build, e.g. after an image or font finishes loading. */
  private refresh(): void {
    const { buildIndex, canvas, currentAnimationId, slideIndex } = this.state;

    // A running animation will redraw on its next frame
    if (canvas === null || currentAnimationId !== null) {
      return;
    }

    this.renderCanvas(canvas, slideIndex, buildIndex, null, this.props.scale);
    this.updateNavigator();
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

  updateNavigator(): void {
    const { navigator } = this;
    if (navigator === null) {
      return;
    }
    if (!navigator.isOpen()) {
      this.navigator = null;
      return;
    }

    const { slideIndex, buildIndex } = this.state;
    const next = this.getNextSlideBuild(slideIndex, buildIndex);
    navigator.update(slideIndex, buildIndex, next.slideIndex, next.buildIndex);
    this.updateNavigatorPreviews();
  }

  private updateNavigatorPreviews(): void {
    const { navigator } = this;
    if (navigator === null) {
      return;
    }

    const { slideIndex, buildIndex } = this.state;
    const next = this.getNextSlideBuild(slideIndex, buildIndex);
    this.renderPreview(navigator.currentCanvas, slideIndex, buildIndex);
    if (next.slideIndex === null) {
      this.renderEndCanvas(navigator.nextCanvas);
    } else {
      this.renderPreview(navigator.nextCanvas, next.slideIndex, next.buildIndex);
    }
  }

  /**
   * Renders to a canvas in the navigator window. A canvas can only use web fonts from its own
   * window, so this renders to a canvas in the presentation's window and then copies the result.
   */
  private renderPreview(canvas: HTMLCanvasElement, slideIndex: number, buildIndex: number): void {
    // A hidden preview, or one that hasn't been laid out yet, is drawn once it has a size
    const { clientWidth, ownerDocument } = canvas;
    if (clientWidth === 0) {
      return;
    }

    // Draw at the size that the preview is shown
    const pixelWidth = clientWidth * (ownerDocument.defaultView?.devicePixelRatio ?? 1);
    const resolution = Math.min(1, pixelWidth / this.props.presentation.size.width);
    this.renderCanvas(this.previewCanvas, slideIndex, buildIndex, null, 1, resolution);
    canvas.width = this.previewCanvas.width;
    canvas.height = this.previewCanvas.height;
    canvas.getContext("2d")?.drawImage(this.previewCanvas, 0, 0);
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
