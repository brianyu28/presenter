import { invalidateDrawings } from "../../computed/drawingVersion";
import { DeckHost } from "../../controller/DeckHost";
import { isLiveInput } from "../../live/inputs/LiveInput";
import type { BuildPosition } from "../../live/protocol/channels";
import { watchLiveValues } from "../../live/values/watchLiveValues";
import type { NavigatorView } from "../../navigator/app/startNavigator";
import { isNavigatorPage } from "../../navigator/link";
import { NavigatorBridge } from "../../navigator/NavigatorBridge";
import { Presentation } from "../../types/Presentation";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { waitAtMost } from "../../utils/core/waitAtMost";
import { findSlideIndex } from "../../utils/link/findSlideIndex";
import { createPresentationContainer } from "../../utils/presentation/createPresentationContainer";
import { getImageLoadOrder } from "../../utils/presentation/getImageLoadOrder";
import { getImageUrlById } from "../../utils/presentation/getImageUrlById";
import { getObjectState } from "../../utils/presentation/getObjectState";
import { getShownSlides } from "../../utils/presentation/getShownSlides";
import { isFullBodyPresentation } from "../../utils/presentation/isFullBodyPresentation";
import { getObjectLoaders, prepareObjects } from "../../utils/presentation/prepareObjects";
import { warnAboutPresentation } from "../../utils/presentation/warnAboutPresentation";
import { getBackgroundColor } from "../../utils/slide/getBackgroundColor";
import { loadPresentationState } from "../../utils/storage/loadPresentationState";
import { storePresentationState } from "../../utils/storage/storePresentationState";
import { atMoment } from "../../variables/getVariableMoment";
import { VariableSession } from "../../variables/VariableSession";
import { variableStore } from "../../variables/variableStore";
import { DeckControls } from "./DeckControls";
import { LiveConnection } from "./LiveConnection";
import { Playback } from "./Playback";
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
import { BlankScreen } from "./utils/controls/BlankScreen";
import { createCanvasElement } from "./utils/createCanvasElement";
import { createPath2D } from "./utils/createPath2D";
import { DEFAULT_OBJECT_RENDERERS } from "./utils/defaultObjectRenderers";
import { drawSlide } from "./utils/drawSlide";
import { HandlerLayer } from "./utils/handlers/HandlerLayer";
import { getImageLabel, ImageLoader } from "./utils/ImageLoader";
import { loadPresentationFonts } from "./utils/loadPresentationFonts";
import { RenderObjectError } from "./utils/RenderObjectError";
import { resetCanvas } from "./utils/resetCanvas";
import { ScreenResolution } from "./utils/ScreenResolution";
import { TextLayer } from "./utils/textSelection/TextLayer";
import { TextRecorder } from "./utils/textSelection/TextRecorder";
import { VideoPlayers } from "./utils/videos/VideoPlayers";
import type { WebViewActions } from "./utils/webViews/LiveWebView";
import { WebViewLayers } from "./utils/webViews/WebViewLayers";

/** Longest time to wait for images and fonts before starting a presentation, in milliseconds. */
const IMAGE_LOAD_TIMEOUT = 30_000;
const FONT_LOAD_TIMEOUT = 3_000;

/**
 * Most separate layers to draw in each frame of an animation, for objects that fade as a whole, if
 * they're as big as the slide. There can be more that are smaller. Beyond this, the parts of an
 * object fade separately instead, to keep animations smooth.
 */
const MAX_ANIMATED_LAYERS = 8;

export class BrowserCanvasRenderer {
  props: BrowserCanvasRendererProps;
  state: BrowserCanvasRendererState;

  /** Objects that have thrown while rendering, tracked to avoid logging an error every frame. */
  private readonly failedObjects = new WeakSet<SlideObject>();

  /** The presentation's images, once it has started. */
  private images: ImageLoader | null = null;
  /** Images that hadn't loaded when they were first drawn, which are only asked for once. */
  private readonly missingImages = new Set<string>();

  /** How many pixels slides are drawn with, unless `renderResolution` is set. */
  readonly screenResolution = new ScreenResolution();

  private readonly playback = new Playback(this);
  /** The values that variables were set to by hand. */
  variables: VariableSession;
  private live: LiveConnection | null = null;
  private controls: DeckControls | null = null;
  private blankScreen: BlankScreen | null = null;
  /** How far into the current build it's shown, in milliseconds, or `null` once it has finished. */
  private buildTime: number | null = null;
  /** Text over the canvas that people can select, unless `textSelection` is off. */
  private textLayer: TextLayer | null = null;
  /** What's clicked and dragged over the canvas, unless `interactive` and `links` are off. */
  private handlerLayer: HandlerLayer | null = null;
  /** The slide's videos, unless `playVideos` is off. */
  private videos: VideoPlayers | null = null;
  /** The deck's side of its navigator windows, for decks that fill their page. */
  private bridge: NavigatorBridge | null = null;
  /** The navigator, when this page is one. */
  private navigatorView: NavigatorView | null = null;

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
    this.variables = this.createVariableSession();
  }

  /** Starts the presentation, or restarts it if it has already started. */
  async present(): Promise<void> {
    const { presentation, element } = this.props;

    this.destroy();
    this.abortController = new AbortController();
    const { signal } = this.abortController;
    this.variables = this.createVariableSession();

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

    const loadedState = loadPresentationState(presentation, this.props.cacheDurationMinutes);
    const images = new ImageLoader(getImageUrlById(presentation), () => {
      // Computed objects can lay out differently once they can measure the image
      if (!signal.aborted && this.images === images) {
        this.redraw();
        this.live?.updatePreview();
      }
    });

    await Promise.all([
      this.loadImages(images, loadedState?.slideIndex ?? 0, signal),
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
    this.images = images;
    const { imageById } = images;

    // Redraw text once its font is available, and while live values animate to new data
    document.fonts?.addEventListener("loadingdone", () => this.redraw(), { signal });
    watchLiveValues(
      () => this.refresh(),
      () => this.state.currentAnimationId === null && this.updateDescription(),
      this.variables,
      signal,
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

    variableStore.sessions.add(this.variables);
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

    element.replaceChildren();
    container.appendChild(accessibleDescriptionElement);
    container.appendChild(canvas);
    element.appendChild(container);
    webViews.attach(container);
    if (this.props.renderResolution === undefined) {
      this.screenResolution.follow(canvas, presentation.size, () => this.refresh(), signal);
    }
    const { interactive = true, links = true } = this.props;
    if (interactive || links) {
      const actions = {
        ...this.createActions(isFullBody ? null : container),
        isPlaying: () => this.state.currentAnimationId !== null,
        getVersion: () => this.variables.version,
      };
      this.handlerLayer = new HandlerLayer(
        canvas,
        container,
        presentation.size,
        { interactive, links },
        actions,
        signal,
      );
    }
    if (this.props.textSelection !== false) {
      this.textLayer = new TextLayer(canvas, element, container, presentation.size, signal);
    }

    if (this.props.playVideos !== false) {
      this.videos = new VideoPlayers(
        () => this.refresh(),
        (src, video) => images.addFirstFrame(src, video),
      );
    }

    const host = this.createDeckHost();
    this.bridge = isFullBody ? new NavigatorBridge(host) : null;
    this.live = new LiveConnection(this, this.bridge, () => {
      this.controls?.update();
      this.bridge?.update();
    });
    this.controls = new DeckControls(this, this.playback, this.live, container, signal);
    void this.live.start(host, signal);
    this.variables.subscribe(() => this.live?.updatePreview());

    if (loadedState !== null) {
      this.renderSlide(loadedState.slideIndex, loadedState.buildIndex);
    } else {
      this.renderSlide(0);
    }
  }

  /**
   * Loads the images that a slide needs, or that the whole presentation does with
   * `loadAllImagesBeforePresenting`, and then the rest without waiting for them.
   */
  private async loadImages(
    images: ImageLoader,
    slideIndex: number,
    signal: AbortSignal,
  ): Promise<void> {
    const { presentation, loadAllImagesBeforePresenting = false } = this.props;
    const { needed, rest } = getImageLoadOrder(presentation, slideIndex);
    const first = loadAllImagesBeforePresenting ? [...needed, ...rest] : needed;
    if (!(await waitAtMost(images.loadAll(first), IMAGE_LOAD_TIMEOUT))) {
      const pending = first.filter((id) => images.imageById[id] === undefined);
      console.warn("Starting before images have loaded:", pending.map(getImageLabel));
    }
    void images.loadInOrder(rest, signal);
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
      variables: this.variables,
      draw: (canvas, position) => this.drawPreview(canvas, position),
    });
  }

  private createVariableSession(): VariableSession {
    return new VariableSession(
      this.props.presentation,
      () => this.navigatorView?.position ?? this.playback.position,
    );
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

  private createWebViews(
    canvas: HTMLCanvasElement | null,
    keyTarget: HTMLElement | null,
  ): WebViewLayers {
    return new WebViewLayers(canvas, this.props.presentation, this.createActions(keyTarget));
  }

  /** What web views and clicked objects can do, like changing slides as the keyboard does. */
  private createActions(
    /** What listens for keys, or `null` if the whole page does */
    keyTarget: HTMLElement | null,
  ): WebViewActions {
    const { presentation } = this.props;
    return {
      focus: () => (keyTarget ?? window).focus({ preventScroll: true }),
      next: () => this.next(),
      previous: () => this.previous(),
      goTo: (slide, build = 0) => {
        const slideIndex = findSlideIndex(presentation.slides, slide);
        if (slideIndex === -1) {
          console.warn(`Can't go to slide "${slide}", which isn't in the presentation.`);
        }
        // Following a link to the start keeps variables as they are, unlike starting over
        this.playback.goTo({ slide: slideIndex, build }, true);
      },
    };
  }

  /** Commands from a navigator or phone remote, and what they need to know about the deck. */
  private createDeckHost(): DeckHost {
    const { presentation } = this.props;
    return {
      presentation,
      position: () => this.playback.position,
      next: (position) => this.playback.getNext(position),
      goNext: (skipBuilds) => this.next(skipBuilds),
      goPrevious: (skipBuilds) => this.previous(skipBuilds),
      goTo: (position, isReturning) => this.playback.goTo(position, isReturning),
      variables: this.variables,
      inputsAt: ({ slide, build }) => {
        const objectState = this.getObjectState(slide, build);
        return Array.from(objectState.values()).filter(isLiveInput);
      },
      isJoinScreenShown: () => this.live?.isJoinScreenShown ?? false,
      setJoinScreen: (shown) => this.live?.setJoinScreen(shown),
      isBlank: () => this.isBlank,
      setBlank: (blank) => this.setBlank(blank),
    };
  }

  /**
   * Stops the presentation and removes it from the page, along with its event listeners. Call
   * `present` to start it again.
   */
  destroy(): void {
    this.playback.cancelAnimation();
    this.abortController.abort();
    this.live?.close();
    this.live = null;
    this.bridge?.close();
    this.bridge = null;
    this.navigatorView?.destroy();
    this.navigatorView = null;
    this.controls?.destroy();
    this.controls = null;
    this.textLayer = null;
    this.handlerLayer = null;
    this.videos?.destroy();
    this.videos = null;
    this.blankScreen?.destroy();
    this.blankScreen = null;
    variableStore.sessions.delete(this.variables);
    this.images = null;
    this.missingImages.clear();
    this.state.webViews?.destroy();
    this.state.container?.remove();
    this.state = createBrowserCanvasRendererState();
    this.props.element.style.cursor = "";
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
      this.playback.cancelAnimation();
    }

    const didSlideIndexChange = this.state.slideIndex !== slideIndex;
    // The navigator and notes update right away when a transition starts, rather than at its end
    const isNewBuild = buildTime === null || didSlideIndexChange;
    if (didSlideIndexChange) {
      this.live?.leaveJoinSlide();
    }
    this.state.slideIndex = slideIndex;
    this.state.buildIndex = buildIndex;
    this.buildTime = buildTime;

    // Store state in local storage
    if (isNewBuild) {
      storePresentationState({ title: presentation.title, slideIndex, buildIndex });
    }

    if (canvas === null) {
      return;
    }

    this.textLayer?.clear();
    this.drawPresented(canvas);

    if (isNewBuild) {
      this.updateDescription();
      this.bridge?.update();
      this.live?.update();
    }
    this.controls?.update();
  }

  /** Describes the current build for screen readers. */
  private updateDescription(): void {
    const { accessibleDescriptionElement, buildIndex, slideIndex } = this.state;
    const slide = getShownSlides(this.props.presentation)[slideIndex];
    if (accessibleDescriptionElement !== null && slide !== undefined) {
      try {
        const objectState = this.getObjectState(slideIndex, buildIndex);
        updateAccessibleDescription(
          accessibleDescriptionElement,
          getAccessibleDescription(slide, objectState),
        );
      } catch (error) {
        // A function of the presentation's own can fail, which shouldn't stop the slide from showing
        console.error("Could not describe the slide:", error);
      }
    }
  }

  /** Returns how the objects on a slide are once a build finishes. */
  private getObjectState(
    slideIndex: number,
    buildIndex: number,
  ): ReturnType<typeof getObjectState> {
    const { presentation } = this.props;
    const slide = getShownSlides(presentation)[slideIndex];
    return slide === undefined
      ? new Map()
      : atMoment(
          presentation,
          { slideIndex, buildIndex },
          () => getObjectState({ slide, buildIndex, buildTime: null }),
          this.variables,
        );
  }

  /** Redraws the current build once more can be drawn, e.g. after a font or image finishes loading. */
  private redraw(): void {
    invalidateDrawings();
    this.refresh();
  }

  /**
   * Loads an image right away that's needed before it has loaded, or that wasn't known about, like
   * one that a live value chose.
   */
  private loadMissingImage(id: string, path: string | null = id): void {
    if (!this.missingImages.has(id)) {
      this.missingImages.add(id);
      void this.images?.load(id, path);
    }
  }

  /** Redraws the current build, e.g. as live values change. */
  private refresh(): void {
    const { canvas, currentAnimationId } = this.state;
    if (this.navigatorView !== null) {
      this.navigatorView.redraw();
      return;
    }

    // A running animation will redraw on its next frame
    if (canvas === null || currentAnimationId !== null) {
      return;
    }

    this.drawPresented(canvas);
  }

  /** Draws the current build where it's presented. */
  private drawPresented(canvas: HTMLCanvasElement): void {
    const { buildTime } = this;
    const { buildIndex, slideIndex } = this.state;
    const { still, moving } = this.screenResolution;
    const resolution = this.props.renderResolution ?? (buildTime === null ? still : moving);
    this.renderCanvas(canvas, slideIndex, buildIndex, buildTime, this.props.scale, resolution);
    atMoment(
      this.props.presentation,
      { slideIndex, buildIndex, buildTime },
      () => variableStore.notify(this.variables),
      this.variables,
    );
  }

  /** Draws a build, or a moment of the animation to it, on any canvas. */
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
    const handlers = (isPresented && this.handlerLayer) || undefined;
    const videos = (isPresented && this.videos) || undefined;

    // Objects that can't be rendered, which are left out rather than losing the rest of the slide
    const skippedObjects = new Set<SlideObject>();
    let isDrawn = false;
    // Text can be selected once a build finishes, so that animations stay smooth
    const textLayer = isPresented && buildTime === null ? this.textLayer : null;
    let textRecorder: TextRecorder | null = null;

    // An object that fails leaves the slide incomplete, so start over without it
    while (!isDrawn) {
      resetCanvas(canvas, canvasSize);
      if (isPresented) {
        const transitionTime = buildIndex === 0 ? buildTime : null;
        const backgroundColor = getBackgroundColor(presentation, slideIndex, transitionTime);
        webViews?.startFrame({ slideIndex, buildIndex }, backgroundColor);
        handlers?.startFrame();
        videos?.startFrame(slideIndex);
      }
      textRecorder = textLayer && new TextRecorder(canvas);
      try {
        drawSlide({
          ctx: {
            type: CanvasContextType.Browser,
            context,
            isPreview: this.state.canvas !== null && !isPresented,
            layerBudget: buildTime === null ? undefined : { remaining: MAX_ANIMATED_LAYERS },
          },
          presentation,
          slideIndex,
          buildIndex,
          buildTime,
          createPath2D,
          handlers,
          handSetValues: this.variables,
          imageById: this.state.imageById,
          loadMissingImage: (id, path) => this.loadMissingImage(id, path),
          objectRenderers: textRecorder?.watch(objectRenderers) ?? objectRenderers,
          resolution,
          scale,
          skippedObjects,
          videos,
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
      handlers?.endFrame();
      videos?.endFrame();
    }
    textLayer?.show(textRecorder?.lines ?? []);
  }

  /** Goes to the next build, or only shows the slide again if the screen is black. */
  next(skipIntermediateBuilds: boolean = false): void {
    this.hideCursor();
    if (this.isBlank) {
      this.setBlank(false);
    } else {
      this.playback.next(skipIntermediateBuilds);
    }
  }

  /** Goes to the previous build, or only shows the slide again if the screen is black. */
  previous(skipIntermediateBuilds: boolean = false): void {
    this.hideCursor();
    if (this.isBlank) {
      this.setBlank(false);
    } else {
      this.playback.previous(skipIntermediateBuilds);
    }
  }

  /** Whether the screen is black, with the slides hidden. */
  get isBlank(): boolean {
    return this.blankScreen?.isShown ?? false;
  }

  /**
   * Fades to black, so that people look at the speaker, or back to the slides. Videos and the build
   * that's playing wait until the slides are back.
   */
  setBlank(blank: boolean): void {
    const { container } = this.state;
    if (blank === this.isBlank || container === null) {
      return;
    }
    this.blankScreen ??= new BlankScreen(container);
    if (blank) {
      this.hideCursor();
      this.state.webViews?.releaseKeyboard();
      this.blankScreen.show();
    } else {
      this.blankScreen.hide();
    }
    this.videos?.setPaused(blank);
    this.bridge?.update();
    this.live?.update();
  }

  /** Whether there's anything after the build that's showing. */
  hasNext(): boolean {
    return this.playback.getNext(this.playback.position) !== null;
  }

  /** Whether there's anything before the build that's showing. */
  hasPrevious(): boolean {
    const { slide, build } = this.playback.position;
    return slide > 0 || build > 0;
  }

  private hideCursor(): void {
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
