import { WebView } from "../../../../objects/WebView";
import { Color } from "../../../../types/Color";
import { ObjectType } from "../../../../types/ObjectType";
import { Presentation } from "../../../../types/Presentation";
import { SlideObject } from "../../../../types/SlideObject";
import { getRgbStringForColor } from "../../../../utils/color/getRgbStringForColor";
import { getOriginalObject } from "../../../../utils/transition/copyObjects";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { getSlidePlacement } from "../getSlidePlacement";
import { getSlideTransform } from "../getSlideTransform";
import { createSlideLayer, fitSlideLayers } from "../slideLayers";
import { BuildPosition, LiveWebView, WebViewActions, WebViewIdentity } from "./LiveWebView";

interface ShowArgs {
  /** The canvas that the web view goes with, whose transform puts the top left of its box at 0, 0 */
  readonly ctx: UnifiedCanvasContext;
  readonly object: WebView;
  readonly originalObject: SlideObject;
  readonly drawnBy: SlideObject | undefined;
  readonly opacity: number;
}

/**
 * Shows a presentation's web views in front of and behind its canvas. A canvas can't draw live
 * HTML, so in each frame that's drawn, their elements are moved to where the objects are.
 */
export class WebViewLayers {
  private readonly layers = { above: createSlideLayer(), below: createSlideLayer() };
  private readonly shown = new Set<LiveWebView>();
  private stopFitting = () => {};

  /** Web views in the frame that's being drawn, in order */
  private readonly drawn = new Set<LiveWebView>();
  /** How many web views each computed object has drawn in this frame */
  private readonly countBySource = new Map<SlideObject, number>();
  private position: BuildPosition = { slideIndex: 0, buildIndex: 0 };
  private hasBelow = false;
  /** The color behind the slide in this frame */
  private backgroundColor: Color = Color.TRANSPARENT;
  private isEndingFrame = false;

  constructor(
    /** The canvas that shows the slides, or `null` if there are only previews of them */
    private readonly canvas: HTMLCanvasElement | null,
    private readonly presentation: Presentation,
    private readonly actions: WebViewActions,
  ) {}

  /** Adds the layers around the canvas, once it's in its container. */
  attach(container: HTMLElement): void {
    this.canvas?.before(this.layers.below.host);
    this.canvas?.after(this.layers.above.host);
    this.stopFitting = fitSlideLayers(
      Object.values(this.layers),
      this.presentation.size,
      container,
    );
  }

  startFrame(position: BuildPosition, backgroundColor: Color): void {
    this.position = position;
    this.backgroundColor = backgroundColor;
    this.drawn.clear();
    this.countBySource.clear();
    this.hasBelow = false;
  }

  /** Shows a web view live, or returns `false` if it's in a picture, like one for the navigator. */
  show({ ctx, drawnBy, object, opacity, originalObject }: ShowArgs): boolean {
    const placement = getSlidePlacement(ctx);
    const totalOpacity = opacity * placement.opacity;
    if (this.canvas === null || placement.ctx.context.canvas !== this.canvas) {
      return false;
    }

    const drawnObject = drawnBy ?? originalObject;
    const source = getOriginalObject(drawnObject);
    const index = this.countBySource.get(source) ?? 0;
    this.countBySource.set(source, index + 1);
    const key = object.key ?? (drawnBy?.key != null ? JSON.stringify([drawnBy.key, index]) : null);
    const identity: WebViewIdentity = { source, index, key };

    const view = this.find(identity, object) ?? this.create(identity, object);
    this.drawn.add(view);
    if (source === drawnObject) {
      view.identity = identity;
      view.position = this.position;
    }
    // Copies are of what's leaving in a transition, so those stay on the slide they're from

    const { content } = this.layers[object.layer];
    if (view.frame.parentElement !== content) {
      moveElement(content, view.frame);
    }
    if (object.layer === "below") {
      this.hasBelow = true;
    }
    // The canvas has a hole as see-through as the web view is, if it's behind that
    const elementOpacity = object.layer === "above" || totalOpacity <= 0 ? totalOpacity : 1;
    const transform = getSlideTransform(ctx, this.presentation.size);
    view.update(object, transform, elementOpacity, this.drawn.size);
    return true;
  }

  endFrame(): void {
    // Clicks go through the canvas to what's behind it
    if (this.canvas !== null) {
      this.canvas.style.pointerEvents = this.hasBelow ? "none" : "";
    }
    // Shows around the edges of holes in the canvas, which are slightly see-through
    this.layers.below.host.style.backgroundColor = this.hasBelow
      ? getRgbStringForColor(this.backgroundColor)
      : "";

    this.isEndingFrame = true;
    try {
      for (const view of [...this.shown]) {
        const isDrawn = this.drawn.has(view);
        const isOnSlide = view.position.slideIndex === this.position.slideIndex;
        if (isOnSlide) {
          view.position = this.position;
        }
        if (!isDrawn && (!isOnSlide || isExtraCopy(view))) {
          this.shown.delete(view);
          view.remove();
        } else if (!isDrawn) {
          // It's still on the slide, but in something that isn't drawn now, like a group with no size
          view.hide();
        }
      }
      // Its elements are in place by now, so that its HTML can be measured
      for (const view of [...this.shown]) {
        view.mount();
        view.notify();
      }
    } finally {
      this.isEndingFrame = false;
    }
  }

  destroy(): void {
    this.stopFitting();
    for (const view of this.shown) {
      view.remove();
    }
    this.shown.clear();
    for (const { host } of Object.values(this.layers)) {
      host.remove();
    }
  }

  /** Makes key presses go to the presentation, if they were going to a web view. */
  releaseKeyboard(): void {
    this.shown.forEach((view) => view.releaseKeyboard());
  }

  private find({ index, key, source }: WebViewIdentity, object: WebView): LiveWebView | undefined {
    const candidates = [...this.shown].filter(
      (view) => !this.drawn.has(view) && view.canShow(object),
    );
    return (
      candidates.find(({ identity }) => identity.source === source && identity.index === index) ??
      candidates.find(({ identity }) => key !== null && identity.key === key)
    );
  }

  private create(identity: WebViewIdentity, object: WebView): LiveWebView {
    // Changing slides while one is being drawn would leave the frame half done
    const run = (action: () => void) => (this.isEndingFrame ? queueMicrotask(action) : action());
    const view = new LiveWebView(object, identity, this.position, {
      focus: this.actions.focus,
      next: () => run(this.actions.next),
      previous: () => run(this.actions.previous),
      goTo: (slide, buildIndex) => run(() => this.actions.goTo(slide, buildIndex)),
    });
    this.shown.add(view);
    return view;
  }
}

/** Whether an object was drawn twice at once, like in a grid that's leaving and one that's arriving. */
function isExtraCopy({ identity: { index, source } }: LiveWebView): boolean {
  return index > 0 && source.objectType === ObjectType.WEB_VIEW;
}

/** Moves an element without loading its pages again, in browsers that can. */
function moveElement(host: HTMLElement, element: HTMLElement): void {
  const { moveBefore } = host as { moveBefore?: (node: Node, child: Node | null) => void };
  if (moveBefore !== undefined && element.isConnected) {
    moveBefore.call(host, element, null);
  } else {
    host.append(element);
  }
}
