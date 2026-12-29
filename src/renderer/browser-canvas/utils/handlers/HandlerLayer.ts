import { resolveLiveProps } from "../../../../live/values/resolveLiveValues";
import { BoundingBox } from "../../../../types/BoundingBox";
import { Position } from "../../../../types/Position";
import { Size } from "../../../../types/Size";
import { SlideObject } from "../../../../types/SlideObject";
import { getOriginalObject } from "../../../../utils/transition/copyObjects";
import { BrowserCanvasObjectRendererArgs } from "../../types/BrowserCanvasObjectRenderer";
import { describeObjects } from "../accessibility/accessibleDescription";
import { getSlidePlacement } from "../getSlidePlacement";
import { getVisibleTransform } from "../getVisibleTransform";
import { createSlideLayer, fitSlideLayers } from "../slideLayers";
import { SELECTING_ATTRIBUTE } from "../textSelection/setupBlankSpaceSelection";
import { cropToVisible } from "./cropToVisible";
import { getLinkAreas } from "./getLinkAreas";
import { HandlerActions, ObjectButton } from "./ObjectButton";

/** How small a button can be on the page, in CSS pixels, however small its object is. */
const MIN_BUTTON_SIZE = 24;

const LAYER_CLASS = "presenter-handlers";

/** Buttons that are only clicked, so that swipes from them can still change slides. */
export const CLICK_BUTTONS = `.${LAYER_CLASS} > :not([data-drags])`;

const STYLES = `
.${LAYER_CLASS} > * {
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
.${LAYER_CLASS} > :focus-visible {
  outline: calc(3 * var(--pixel)) solid #4c8dff;
  outline-offset: calc(2 * var(--pixel));
  box-shadow: 0 0 0 calc(2 * var(--pixel)) #fff;
}
.${LAYER_CLASS} > [data-drags] {
  cursor: grab;
  touch-action: none;
}
.${LAYER_CLASS} > [data-drags]:active {
  cursor: grabbing;
}
/* A link in the middle of some text doesn't get in the way of selecting the text */
[${SELECTING_ATTRIBUTE}] .${LAYER_CLASS} > * {
  pointer-events: none;
}
/* The pointer is hidden while presenting, until it moves */
[style*="cursor: none"] .${LAYER_CLASS} > * {
  cursor: none;
}
`;

/**
 * Puts invisible buttons over the objects with an `onClick` or `onDrag`, and over links, since a
 * canvas can't be clicked in parts. In each frame that's drawn, they're moved to where those are.
 */
export class HandlerLayer {
  private readonly layer = createSlideLayer();
  /** By the object on the slide, then by which of the objects that it draws it's for */
  private readonly buttons = new Map<SlideObject, Map<string, ObjectButton>>();
  private readonly drawn = new Set<ObjectButton>();
  private readonly countBySource = new Map<SlideObject, number>();
  /** How big a CSS pixel is in the slide's pixels. */
  private pixel = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    container: HTMLElement,
    private readonly size: Size,
    /** Which of these can be clicked */
    private readonly enabled: { readonly interactive: boolean; readonly links: boolean },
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

  /** Puts buttons over an object that's being drawn and any links in it, if it can be seen. */
  add(args: BrowserCanvasObjectRendererArgs<SlideObject>): void {
    const { ctx, drawnBy, getCurrentObject, object, originalObject, place, visibleBox } = args;
    const toSlide = getVisibleTransform(args);
    if (toSlide === null || getSlidePlacement(ctx).ctx.context.canvas !== this.canvas) {
      return;
    }

    // Objects that a computed object draws are made anew each time
    const source = getOriginalObject(drawnBy ?? originalObject);
    const index = this.countBySource.get(source) ?? 0;
    this.countBySource.set(source, index + 1);
    const objectId = (drawnBy && object.key) ?? index;
    const buttons = this.buttons.get(source) ?? new Map<string, ObjectButton>();
    this.buttons.set(source, buttons);

    const show = (part: number, target: SlideObject, wholeBox: BoundingBox, name: string) => {
      // One that's dragged keeps its button, even while it's somewhere that it can't be seen
      const box = target.onDrag ? wholeBox : cropToVisible(wholeBox, toSlide, visibleBox);
      if (box === null) {
        return;
      }
      const type = typeof target.link === "string" ? "a" : "button";
      const id = JSON.stringify([objectId, part, type]);
      const button =
        buttons.get(id) ?? new ObjectButton(type, this.actions, (event) => this.locate(event));
      buttons.set(id, button);
      button.update(target, { ...place, box }, toSlide, MIN_BUTTON_SIZE * this.pixel, name);
      this.drawn.add(button);
    };

    const areas = this.enabled.links ? getLinkAreas(args) : [];
    const { onClick = null, onDrag = null } = this.enabled.interactive ? object : {};
    const link = areas.find(({ text }) => text === null)?.link ?? null;
    const box = place.getBox();
    if (box !== null && (onClick !== null || onDrag !== null || link !== null)) {
      const names = describeObjects([originalObject], (other) =>
        other === originalObject ? object : (getCurrentObject(other) ?? resolveLiveProps(other)),
      );
      const name = object.description ?? (names.join(", ") || object.objectType);
      show(0, { ...object, link, onClick, onDrag }, box, name);
    }
    areas
      .filter(({ text }) => text !== null)
      .forEach(({ box, link, text }, linkIndex) =>
        show(linkIndex + 1, { ...object, link, onClick: null, onDrag: null }, box, text!),
      );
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
