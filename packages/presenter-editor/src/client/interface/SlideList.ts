import { type BrowserCanvasRenderer, getShownSlides, type Presentation } from "presenter";

import { getSlideStates } from "../session/slideChanges";
import { drawSlide } from "../session/slideImages";
import { createElement } from "./dom";
import { DropMarker, getDropIndex, getDropSide } from "./dropping";

interface SlideListProps {
  readonly onSelect: (index: number) => void;
  readonly onMove: (from: number, to: number) => void;
  readonly onContextMenu: (index: number, event: MouseEvent) => void;
}

interface Item {
  readonly element: HTMLElement;
  readonly button: HTMLButtonElement;
  readonly canvas: HTMLCanvasElement;
  readonly title: HTMLElement;
}

const THUMBNAIL_WIDTH = 320;

/** A list of a presentation's slides, with a picture of each one. */
export class SlideList {
  readonly element = createElement("ol", { className: "slides" });
  private items: Item[] = [];
  private source: { renderer: BrowserCanvasRenderer; presentation: Presentation } | null = null;
  private currentIndex = -1;
  private draggedIndex: number | null = null;
  /** The slides that need a new picture, which are only drawn once they're visible */
  private readonly outdated = new Set<number>();
  private isDrawing = false;
  /** How each slide was when its picture was drawn, to only draw the ones that change again */
  private drawnStates: string[] = [];
  /** The slides that can be seen in the list */
  private readonly visible = new Set<number>();
  private readonly visibility = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        const index = this.items.findIndex(({ element }) => element === target);
        if (isIntersecting && index !== -1) {
          this.visible.add(index);
        } else {
          this.visible.delete(index);
        }
      }
      this.drawNext();
    },
    { root: this.element },
  );
  private readonly dropMarker = new DropMarker();

  constructor(private readonly props: SlideListProps) {
    this.element.addEventListener("dragleave", () => this.dropMarker.show(null));
  }

  /** Shows the slides of a presentation that's loaded, keeping old pictures until there are new ones. */
  update(renderer: BrowserCanvasRenderer, presentation: Presentation): void {
    this.source = { renderer, presentation };
    const { slides } = presentation;
    while (this.items.length < slides.length) {
      const item = this.createItem(this.items.length);
      this.items.push(item);
      this.element.append(item.element);
      this.visibility.observe(item.element);
    }
    // The items that stay are left where they are, so that one that has the focus keeps it
    for (const { element } of this.items.splice(slides.length)) {
      this.visibility.unobserve(element);
      element.remove();
    }
    const states = getDrawnStates(presentation);
    for (const [index, { button, title }] of this.items.entries()) {
      const text = slides[index]!.title || "Untitled";
      title.textContent = text;
      button.title = text;
      if (states[index] === "" || states[index] !== this.drawnStates[index]) {
        this.outdated.add(index);
      }
    }
    this.drawnStates = states;
    this.drawNext();
  }

  /** Stops using a presentation, since it's about to reload. */
  pause(): void {
    this.source = null;
  }

  setCurrent(index: number): void {
    if (index === this.currentIndex) {
      return;
    }
    this.currentIndex = index;
    for (const [itemIndex, { button }] of this.items.entries()) {
      button.ariaCurrent = itemIndex === index ? "true" : null;
    }
    this.items[index]?.element.scrollIntoView({ block: "nearest" });
  }

  private createItem(index: number): Item {
    const canvas = createElement("canvas");
    const title = createElement("span");
    const button = createElement(
      "button",
      {
        draggable: true,
        onclick: () => this.props.onSelect(index),
        oncontextmenu: (event) => this.props.onContextMenu(index, event),
      },
      [canvas, title],
    );
    const element = createElement("li", {}, [button]);

    button.addEventListener("dragstart", (event) => {
      this.draggedIndex = index;
      event.dataTransfer?.setData("text/plain", title.textContent ?? "");
    });
    button.addEventListener("dragend", () => {
      this.draggedIndex = null;
      this.dropMarker.show(null);
    });
    element.addEventListener("dragover", (event) => {
      if (this.draggedIndex !== null) {
        event.preventDefault();
        this.dropMarker.show(element, getDropSide(event, element, "y"));
      }
    });
    element.addEventListener("drop", (event) => {
      event.preventDefault();
      const from = this.draggedIndex;
      this.dropMarker.show(null);
      const to = from === null ? null : getDropIndex(from, index, getDropSide(event, element, "y"));
      if (from !== null && to !== null && to !== from) {
        this.props.onMove(from, to);
      }
    });
    return { element, button, canvas, title };
  }

  /** Draws one slide at a time, so that the rest of the editor stays responsive. */
  private drawNext(): void {
    if (this.isDrawing || this.source === null) {
      return;
    }
    const index = Math.min(
      ...[...this.visible].filter(
        (visible) => this.outdated.has(visible) && visible < this.items.length,
      ),
    );
    if (!Number.isFinite(index)) {
      return;
    }
    this.isDrawing = true;
    window.setTimeout(() => {
      this.isDrawing = false;
      if (this.source !== null && this.items[index] !== undefined) {
        this.outdated.delete(index);
        this.draw(this.source, index, this.items[index].canvas);
      }
      this.drawNext();
    });
  }

  private draw(
    { presentation, renderer }: NonNullable<SlideList["source"]>,
    index: number,
    canvas: HTMLCanvasElement,
  ): void {
    try {
      drawSlide({ presentation, renderer }, index, canvas, THUMBNAIL_WIDTH);
    } catch (error) {
      // One slide that can't be drawn shouldn't stop the others
      console.warn(error);
    }
  }
}

/**
 * Returns what each slide's picture depends on: the slide, and the presentation's own options, like
 * its background. A slide that can't be described this way is always drawn again.
 */
function getDrawnStates(presentation: Presentation): string[] {
  let options: string;
  try {
    options = JSON.stringify({ ...presentation, slides: undefined });
  } catch {
    return presentation.slides.map(() => "");
  }
  // Functions that make a background or foreground can change without the slides changing
  const shown = { ...presentation, slides: [...getShownSlides(presentation)] };
  return getSlideStates(shown).map((state) => (state === "" ? "" : options + state));
}
