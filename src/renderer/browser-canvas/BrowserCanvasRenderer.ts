import { shouldRestoreNavigatorAfterHotReload } from "../../navigator/navigatorHotReload";
import { NavigatorApi, openNavigator } from "../../navigator/openNavigator";
import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";
import { getSlideAnimationDuration } from "../../utils/animate/getSlideAnimationDuration";
import { getRgbStringForColor } from "../../utils/color/getRgbStringForColor";
import { waitAtMost } from "../../utils/core/waitAtMost";
import { createPresentationContainer } from "../../utils/presentation/createPresentationContainer";
import { getImagePathUrlById } from "../../utils/presentation/getImagePathUrlById";
import { getObjectState } from "../../utils/presentation/getObjectState";
import { getSvgImageUrlById } from "../../utils/presentation/getSvgImageUrlById";
import { isFullBodyPresentation } from "../../utils/presentation/isFullBodyPresentation";
import { setupKeyEventListeners } from "../../utils/presentation/setupKeyEventListeners";
import { loadPresentationState } from "../../utils/storage/loadPresentationState";
import { storePresentationState } from "../../utils/storage/storePresentationState";
import { BrowserCanvasRendererProps } from "./types/BrowserCanvasRendererProps";
import {
  BrowserCanvasRendererState,
  createBrowserCanvasRendererState,
} from "./types/BrowserCanvasRendererState";
import { CanvasContextType, UnifiedCanvasContext } from "./types/UnifiedCanvasContext";
import {
  createAccessibleDescriptionElement,
  getAccessibleDescription,
  updateAccessibleDescription,
} from "./utils/accessibility/accessibleDescription";
import { createCanvasElement } from "./utils/createCanvasElement";
import { createPath2D } from "./utils/createPath2D";
import { DEFAULT_OBJECT_RENDERERS } from "./utils/defaultObjectRenderers";
import { createExtrasElement } from "./utils/extras/createExtrasElement";
import { mountWebExtra } from "./utils/extras/mountWebExtra";
import { loadPresentationFonts } from "./utils/loadPresentationFonts";
import { loadPresentationImages } from "./utils/loadPresentationImages";
import { resetCanvas } from "./utils/resetCanvas";
import { mountVariableControls } from "./utils/variables/mountVariableControls";

/** Longest time to wait for images and fonts before starting a presentation, in milliseconds. */
const IMAGE_LOAD_TIMEOUT = 30_000;
const FONT_LOAD_TIMEOUT = 3_000;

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

    const accessibleDescriptionElement = createAccessibleDescriptionElement(presentation.title);
    const canvas = createCanvasElement(presentation.size);
    const extrasContainer = createExtrasElement(presentation.size);
    extrasContainer.style.transformOrigin = "center center";
    extrasContainer.style.transform = `scale(${scale})`;

    const [imageById] = await Promise.all([
      loadPresentationImages(
        {
          ...getImagePathUrlById(presentation),
          ...presentation.resources.images,
          ...getSvgImageUrlById(presentation),
        },
        { timeout: IMAGE_LOAD_TIMEOUT, onLateImage: () => this.refresh() },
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
  ): void {
    const { objectRenderers, presentation } = this.props;
    const { imageById } = this.state;
    const { failedObjects } = this;

    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      return;
    }

    const context: UnifiedCanvasContext = {
      type: CanvasContextType.Browser,
      context: ctx,
    };

    const slide = presentation.slides[slideIndex];
    if (slide === undefined) {
      resetCanvas(canvas, presentation.size);
      return;
    }

    const objectState = getObjectState({
      slide,
      buildIndex,
      buildTime,
    });

    // Objects that can't be rendered, which are left out rather than losing the rest of the slide
    const skippedObjects = new Set<SlideObject>();
    let didFail = false;

    function renderObject(
      object: SlideObject,
      opacity: number,
      targetContext: UnifiedCanvasContext = context,
    ) {
      const objectRenderer = objectRenderers[object.objectType];
      const currentObject = objectState.get(object);
      if (objectRenderer === undefined || currentObject === undefined) {
        return;
      }
      if (didFail || skippedObjects.has(object)) {
        return;
      }
      try {
        objectRenderer({
          ctx: targetContext,
          originalObject: object,
          imageById,
          object: currentObject,
          opacity,
          renderScale: scale,
          renderObject: (childObject, childOpacity, childContext = targetContext) =>
            renderObject(childObject, childOpacity, childContext),
          getCurrentObject: <TObject extends SlideObject>(object: TObject) =>
            objectState.get(object) as TObject | undefined,
          createPath2D,
          slideSize: presentation.size,
        });
      } catch (error) {
        // An earlier failure could have caused this one
        if (didFail) {
          return;
        }
        didFail = true;
        skippedObjects.add(object);
        if (!failedObjects.has(object)) {
          failedObjects.add(object);
          console.error(`Error rendering ${object.objectType}:`, currentObject, error);
        }
      }
    }

    // An object that fails can leave the canvas transformed or clipped, so start over without it
    do {
      didFail = false;
      resetCanvas(canvas, presentation.size);

      // Render background color.
      ctx.fillStyle = getRgbStringForColor(presentation.backgroundColor);
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      if (scale !== 1) {
        ctx.translate((canvas.width * (1 - scale)) / 2, (canvas.height * (1 - scale)) / 2);
        ctx.scale(scale, scale);
      }

      // Render all objects in the slide.
      for (const object of slide.objects) {
        renderObject(object, 1.0);
      }
    } while (didFail);

    ctx.resetTransform();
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
    this.renderCanvas(this.previewCanvas, slideIndex, buildIndex);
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
      return { slideIndex: slideIndex + 1, buildIndex: 0 };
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
      const startTime = performance.now();
      const animationDuration = getSlideAnimationDuration(nextAnimation);

      const animate = (currentTime: number) => {
        // A frame's timestamp can be slightly earlier than when the key was pressed
        const elapsed = Math.max(0, currentTime - startTime);

        if (elapsed < animationDuration) {
          this.renderSlide(slideIndex, buildIndex + 1, elapsed);
          this.state.currentAnimationId = requestAnimationFrame(animate);
        } else {
          this.renderSlide(slideIndex, buildIndex + 1, null);
        }
      };

      // Start now, so that pressing a key again before the next frame moves on from this build
      animate(startTime);
    } else if (slideIndex + 1 < presentation.slides.length) {
      this.renderSlide(slideIndex + 1);
    } else {
      // At the end of the presentation, skip to the end of the slide
      this.renderSlide(slideIndex, currentSlide.animations.length);
    }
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
    const { presentation } = this.props;
    const { slideIndex, buildIndex } = this.state;

    const currentSlide = presentation.slides[slideIndex];
    if (currentSlide === undefined) {
      return false;
    }

    const nextAnimation = currentSlide.animations[buildIndex];
    if (nextAnimation !== undefined) {
      return true;
    } else if (slideIndex + 1 < presentation.slides.length) {
      return true;
    }

    return false;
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
