import { resolveLiveProps } from "../../../../live/values/resolveLiveValues";
import { Position } from "../../../../types/Position";
import { Size } from "../../../../types/Size";
import { SlideObject } from "../../../../types/SlideObject";
import { getObjectBounds } from "../../../../utils/layout/getObjectBounds";
import { getOriginalObject } from "../../../../utils/transition/copyObjects";
import { BrowserCanvasObjectRendererArgs } from "../../types/BrowserCanvasObjectRenderer";
import { describeObjects } from "../accessibility/accessibleDescription";
import { getSlidePlacement } from "../getSlidePlacement";
import { getSlideTransform } from "../getSlideTransform";
import { createSlideLayer, fitSlideLayers } from "../slideLayers";
import { HandlerActions, ObjectButton } from "./ObjectButton";

/** How small a button can be on the page, in CSS pixels, however small its object is. */
const MIN_BUTTON_SIZE = 24;

const LAYER_CLASS = "presenter-handlers";

/** Buttons that are only clicked, so that swipes from them can still change slides. */
export const CLICK_BUTTONS = `.${LAYER_CLASS} > button:not([data-drags])`;

const STYLES = `
.${LAYER_CLASS} > button {
  position: absolute;
  left: 0;
  top: 0;
  margin: 0;
  padding: 0;
  border: none;
  background: none;
  transform-origin: 0 0;
  pointer-events: auto;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.${LAYER_CLASS} > button:focus-visible {
  outline: calc(3 * var(--pixel)) solid #4c8dff;
  outline-offset: calc(2 * var(--pixel));
  box-shadow: 0 0 0 calc(2 * var(--pixel)) #fff;
}
.${LAYER_CLASS} > button[data-drags] {
  cursor: grab;
  touch-action: none;
}
.${LAYER_CLASS} > button[data-drags]:active {
  cursor: grabbing;
}
/* The pointer is hidden while presenting, until it moves */
[style*="cursor: none"] .${LAYER_CLASS} > button {
  cursor: none;
}
`;

/**
 * Puts invisible buttons over the objects with an `onClick` or `onDrag`, since a canvas can't be
 * clicked in parts. In each frame that's drawn, they're moved to where the objects are.
 */
export class HandlerLayer {
  private readonly layer = createSlideLayer();
  /** By the object on the slide, then by which of the objects that it draws it's for */
  private readonly buttons = new Map<SlideObject, Map<string | number, ObjectButton>>();
  private readonly drawn = new Set<ObjectButton>();
  private readonly countBySource = new Map<SlideObject, number>();
  /** How big a CSS pixel is in the slide's pixels. */
  private pixel = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    container: HTMLElement,
    private readonly size: Size,
    private readonly actions: HandlerActions,
    signal: AbortSignal,
  ) {
    const { content, host } = this.layer;
    content.className = LAYER_CLASS;
    const style = document.createElement("style");
    style.textContent = STYLES;
    host.append(style);
    canvas.after(host);
    signal.addEventListener("abort", fitSlideLayers([this.layer], size, container));
  }

  startFrame(): void {
    // The layer is as big as the slide's own size, and scaled to fit
    this.pixel = this.size.width / (this.layer.host.clientWidth || this.size.width);
    this.layer.content.style.setProperty("--pixel", `${this.pixel}px`);
    this.drawn.clear();
    this.countBySource.clear();
  }

  /** Puts a button over an object that's being drawn, if it can be seen. */
  add(args: BrowserCanvasObjectRendererArgs<SlideObject>): void {
    const { ctx, drawnBy, getCurrentObject, object, originalObject, slideSize } = args;
    const placement = getSlidePlacement(ctx);
    const toSlide = getSlideTransform(ctx, slideSize);
    const opacity = args.opacity * object.opacity * placement.opacity;
    const bounds = getObjectBounds(object, args, originalObject);
    const isFlat = toSlide[0] * toSlide[3] - toSlide[1] * toSlide[2] === 0;
    if (
      opacity === 0 ||
      isFlat ||
      bounds === null ||
      (object as { drawn?: number }).drawn === 0 ||
      placement.ctx.context.canvas !== this.canvas
    ) {
      return;
    }

    // Objects that a computed object draws are made anew each time
    const source = getOriginalObject(drawnBy ?? originalObject);
    const index = this.countBySource.get(source) ?? 0;
    this.countBySource.set(source, index + 1);
    const id = (drawnBy && object.key) ?? index;
    const buttons = this.buttons.get(source) ?? new Map<string | number, ObjectButton>();
    this.buttons.set(source, buttons);
    const button = buttons.get(id) ?? new ObjectButton(this.actions, (event) => this.locate(event));
    buttons.set(id, button);

    const names = describeObjects([originalObject], (other) =>
      other === originalObject ? object : (getCurrentObject(other) ?? resolveLiveProps(other)),
    );
    const name = object.description ?? (names.join(", ") || object.objectType);
    button.update(object, bounds, toSlide, MIN_BUTTON_SIZE * this.pixel, name);
    this.drawn.add(button);
  }

  /** Takes away the buttons of objects that weren't drawn, and puts the rest in order. */
  endFrame(): void {
    for (const [source, buttons] of this.buttons) {
      for (const [id, button] of buttons) {
        if (!this.drawn.has(button)) {
          button.remove();
          buttons.delete(id);
        }
      }
      if (buttons.size === 0) {
        this.buttons.delete(source);
      }
    }
    const { content } = this.layer;
    [...this.drawn].forEach(({ element }, index) => {
      // Moving an element that's already in place would take its focus away
      if (content.children[index] !== element) {
        content.insertBefore(element, content.children[index] ?? null);
      }
    });
  }

  /** Returns where a pointer is on the slide. */
  private locate({ clientX, clientY }: MouseEvent): Position {
    const { left, top, width } = this.layer.content.getBoundingClientRect();
    const scale = this.size.width / width;
    return Position({ x: (clientX - left) * scale, y: (clientY - top) * scale });
  }
}
