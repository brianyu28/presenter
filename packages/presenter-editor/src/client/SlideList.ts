import type { BrowserCanvasRenderer, Presentation } from "presenter";

import { createElement } from "./dom";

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

  constructor(private readonly props: SlideListProps) {
    this.element.addEventListener("scroll", () => this.drawNext());
    new ResizeObserver(() => this.drawNext()).observe(this.element);
    this.element.addEventListener("dragleave", () => this.showDropPosition(null));
  }

  /** Shows the slides of a presentation that's loaded, keeping old pictures until there are new ones. */
  update(renderer: BrowserCanvasRenderer, presentation: Presentation): void {
    this.source = { renderer, presentation };
    const { slides } = presentation;
    while (this.items.length < slides.length) {
      this.items.push(this.createItem(this.items.length));
    }
    this.items.length = slides.length;
    for (const [index, { button, title }] of this.items.entries()) {
      const text = slides[index]!.title || "Untitled";
      title.textContent = `${index + 1}. ${text}`;
      button.title = text;
      this.outdated.add(index);
    }
    this.element.replaceChildren(...this.items.map(({ element }) => element));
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
      this.showDropPosition(null);
    });
    element.addEventListener("dragover", (event) => {
      if (this.draggedIndex !== null && this.draggedIndex !== index) {
        event.preventDefault();
        this.showDropPosition(index);
      }
    });
    element.addEventListener("drop", (event) => {
      event.preventDefault();
      if (this.draggedIndex !== null) {
        this.props.onMove(this.draggedIndex, index);
      }
      this.showDropPosition(null);
    });
    return { element, button, canvas, title };
  }

  private showDropPosition(index: number | null): void {
    for (const [itemIndex, { element }] of this.items.entries()) {
      const isBefore = this.draggedIndex !== null && index !== null && index < this.draggedIndex;
      element.classList.toggle("drop-before", itemIndex === index && isBefore);
      element.classList.toggle("drop-after", itemIndex === index && !isBefore);
    }
  }

  /** Draws one slide at a time, so that the rest of the editor stays responsive. */
  private drawNext(): void {
    if (this.isDrawing || this.source === null) {
      return;
    }
    const { bottom, top } = this.element.getBoundingClientRect();
    const index = this.items.findIndex(({ element }, itemIndex) => {
      const bounds = element.getBoundingClientRect();
      return this.outdated.has(itemIndex) && bounds.bottom > top && bounds.top < bottom;
    });
    if (index === -1) {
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
    const { size, slides } = presentation;
    // Canvases can only use fonts from their own page, so this draws in the presentation's first
    const source = renderer.state.canvas!.ownerDocument.createElement("canvas");
    try {
      const resolution = THUMBNAIL_WIDTH / size.width;
      const { scale } = renderer.props;
      const buildIndex = slides[index]!.animations.length;
      renderer.renderCanvas(source, index, buildIndex, null, scale, resolution);
      canvas.width = Math.round(size.width * resolution);
      canvas.height = Math.round(size.height * resolution);
      canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
    } catch (error) {
      // One slide that can't be drawn shouldn't stop the others
      console.warn(error);
    }
  }
}
