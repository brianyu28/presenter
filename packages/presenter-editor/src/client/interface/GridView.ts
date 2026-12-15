import { drawSlide, SlideSource } from "../session/slideImages";
import { createElement } from "./dom";
import { DropMarker, getDropIndex, getDropSide } from "./dropping";
import { createIcon } from "./icons";

interface GridProps {
  readonly onSelect: (index: number) => void;
  readonly onMove: (from: number, to: number) => void;
  readonly onClose: () => void;
  /** Returns the folder that each slide's code is in, to group them by */
  readonly getSections: () => Promise<(string | null)[]>;
}

type GridSource = SlideSource;

const GRID_THUMBNAIL_WIDTH = 360;
/** How many slides there are in a section on average, at least, for sections to be shown */
const MIN_SECTION_LENGTH = 3;

/** Shows every slide at once, to go to one or move them around. */
export class GridView {
  private source: GridSource | null = null;
  private currentIndex = 0;
  private draggedIndex: number | null = null;
  private drawTimer = 0;
  private readonly content = createElement("div", { className: "grid-content" });
  readonly element = createElement("div", { className: "grid-view", hidden: true }, [
    createElement("div", { className: "grid-header" }, [
      createElement("h2", {}, ["Slides"]),
      createElement("span", { className: "hint-text" }, ["Drag slides to move them."]),
      createElement("span", { className: "spacer" }),
      createElement(
        "button",
        {
          className: "icon-button",
          title: "Close (Escape)",
          ariaLabel: "Close",
          onclick: () => this.props.onClose(),
        },
        [createIcon("close")],
      ),
    ]),
    this.content,
  ]);

  private readonly dropMarker = new DropMarker();
  constructor(private readonly props: GridProps) {}

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  setOpen(isOpen: boolean): void {
    this.element.hidden = !isOpen;
    if (isOpen) {
      void this.render();
    } else {
      window.clearTimeout(this.drawTimer);
    }
  }

  update(source: GridSource | null, currentIndex: number): void {
    this.source = source;
    this.currentIndex = currentIndex;
    if (this.isOpen) {
      void this.render();
    }
  }

  private async render(): Promise<void> {
    const { source } = this;
    if (source === null) {
      return;
    }
    const sections = await this.props.getSections().catch(() => []);
    if (source !== this.source) {
      return;
    }
    const { size, slides } = source.presentation;
    this.element.style.setProperty("--slide-aspect", `${size.width} / ${size.height}`);
    // Folders only make sections if slides are mostly kept together by them
    const runCount = sections.filter((section, index) => section !== sections[index - 1]).length;
    const hasSections =
      new Set(sections.filter((section) => section !== null)).size > 1 &&
      runCount <= slides.length / MIN_SECTION_LENGTH;
    const canvases: HTMLCanvasElement[] = [];
    const children: HTMLElement[] = [];
    let list: HTMLElement | null = null;
    slides.forEach((slide, index) => {
      const section = sections[index] ?? null;
      if (list === null || (hasSections && section !== (sections[index - 1] ?? null))) {
        if (hasSections) {
          children.push(createElement("h3", { className: "grid-section" }, [section ?? "Other"]));
        }
        list = createElement("ol", { className: "grid-list" });
        children.push(list);
      }
      const canvas = createElement("canvas");
      canvases.push(canvas);
      const card = createElement(
        "li",
        {
          className: index === this.currentIndex ? "current" : "",
          draggable: true,
          ondragstart: (event) => {
            this.draggedIndex = index;
            event.dataTransfer?.setData("text/plain", String(index));
            card.classList.add("dragging");
          },
          ondragend: () => {
            this.draggedIndex = null;
            card.classList.remove("dragging");
            this.dropMarker.show(null);
          },
          ondragover: (event) => {
            if (this.draggedIndex !== null && this.draggedIndex !== index) {
              event.preventDefault();
              this.dropMarker.show(card, getDropSide(event, card, "x"));
            }
          },
          ondrop: (event) => {
            const from = this.draggedIndex;
            if (from === null) {
              return;
            }
            event.preventDefault();
            const to = getDropIndex(from, index, getDropSide(event, card, "x"));
            this.dropMarker.show(null);
            if (to !== from) {
              this.props.onMove(from, to);
            }
          },
        },
        [
          createElement(
            "button",
            {
              title: `Go to slide ${index + 1}`,
              onclick: () => {
                this.props.onSelect(index);
                this.props.onClose();
              },
            },
            [
              canvas,
              createElement("span", { className: "grid-label" }, [
                createElement("b", {}, [String(index + 1)]),
                slide.title || "Untitled",
              ]),
            ],
          ),
        ],
      );
      list!.append(card);
    });
    this.content.replaceChildren(...children);
    this.drawAll(source, canvases);
    this.content.querySelector("li.current")?.scrollIntoView({ block: "nearest" });
  }

  /** Draws slides one at a time, so that the page keeps responding. */
  private drawAll(source: GridSource, canvases: HTMLCanvasElement[]): void {
    window.clearTimeout(this.drawTimer);
    const drawNext = (index: number) => {
      const canvas = canvases[index];
      if (canvas === undefined || source !== this.source || !this.isOpen) {
        return;
      }
      try {
        drawSlide(source, index, canvas, GRID_THUMBNAIL_WIDTH);
      } catch (error) {
        console.warn(error);
      }
      this.drawTimer = window.setTimeout(() => drawNext(index + 1));
    };
    drawNext(0);
  }
}
