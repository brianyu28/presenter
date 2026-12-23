import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import type { Drawing } from "../../runtime/runtime";
import { createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";
import type { Bounds, Point } from "./hitTesting";

const ZOOM_STEP = 1.25;
const MAX_ZOOM = 4;
/** The space around the slide, in pixels */
const PADDING = 24;
/** Space kept below the slide for the box to ask for a change, in pixels */
const COMPOSER_SPACE = 58;

interface Measurement {
  readonly canvas: HTMLCanvasElement;
  readonly canvasRect: DOMRect;
  readonly stageRect: DOMRect;
  readonly scale: number;
}

/** Where the slide is on the screen, which depends on how far it's zoomed in. */
export class Stage {
  readonly element: HTMLElement;
  /** What the stage scrolls in when it's bigger than there's room for */
  readonly workspace: HTMLElement;
  private readonly zoomLabel = createElement("button", {
    className: "zoom-label",
    title: "Fit the slide in the window (⌘0)",
    onclick: () => this.setZoom(1),
  });
  readonly zoomControls = createElement("div", { className: "zoom-controls" }, [
    createElement(
      "button",
      {
        className: "icon-button",
        title: "Zoom out (⌘−)",
        ariaLabel: "Zoom out",
        onclick: () => this.zoomOut(),
      },
      [createIcon("zoomOut")],
    ),
    this.zoomLabel,
    createElement(
      "button",
      {
        className: "icon-button",
        title: "Zoom in (⌘+)",
        ariaLabel: "Zoom in",
        onclick: () => this.zoomIn(),
      },
      [createIcon("zoomIn")],
    ),
  ]);
  /** How much bigger the slide is than it'd be if it fit in the window */
  private zoom = 1;
  /** Where the canvas was measured to be, which is kept until the next frame */
  private measured: Measurement | null = null;

  constructor(private readonly editor: Editor) {
    const { frame, overlay } = editor;
    this.element = createElement("div", { className: "stage" }, [
      frame.element,
      frame.snapshot,
      overlay.element,
    ]);
    this.workspace = createElement("main", {}, [this.element]);
  }

  start(): void {
    new ResizeObserver(() => this.layOut()).observe(this.workspace);
    this.workspace.addEventListener("scroll", () => (this.measured = null), { passive: true });
    this.workspace.addEventListener(
      "wheel",
      (event) => {
        // Pinching on a trackpad scrolls with the Control key held down
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          this.setZoom(this.zoom * Math.exp(-event.deltaY / 100));
        }
      },
      { passive: false },
    );
  }

  zoomIn(): void {
    this.setZoom(this.zoom * ZOOM_STEP);
  }

  zoomOut(): void {
    this.setZoom(this.zoom / ZOOM_STEP);
  }

  /** Changes how big the slide is, keeping the middle of what's visible in the same place. */
  setZoom(zoom: number): void {
    const newZoom = Math.min(MAX_ZOOM, Math.max(1, zoom));
    if (Math.abs(newZoom - this.zoom) < 0.001) {
      return;
    }
    const { clientHeight, clientWidth, scrollHeight, scrollLeft, scrollTop, scrollWidth } =
      this.workspace;
    const centerX = (scrollLeft + clientWidth / 2) / scrollWidth;
    const centerY = (scrollTop + clientHeight / 2) / scrollHeight;
    this.zoom = newZoom;
    this.layOut();
    this.workspace.scrollLeft = centerX * this.workspace.scrollWidth - clientWidth / 2;
    this.workspace.scrollTop = centerY * this.workspace.scrollHeight - clientHeight / 2;
  }

  /** Makes the stage as large as it can be while matching the shape of the slides. */
  layOut(): void {
    const { height, width } = this.editor.session?.presentation.size ?? { width: 16, height: 9 };
    const isZoomed = this.zoom > 1;
    // The box to ask for a change goes over the bottom, and leaves room for itself when it's short
    const reserve = this.editor.agents.isComposerShown ? COMPOSER_SPACE : 0;
    this.workspace.style.paddingBottom = `${reserve + (isZoomed ? PADDING : 0)}px`;
    this.workspace.classList.toggle("zoomed", isZoomed);
    this.zoomLabel.textContent = isZoomed ? `${Math.round(this.zoom * 100)}%` : "Fit";

    const { clientWidth } = this.workspace;
    const clientHeight = this.workspace.clientHeight - reserve;
    const fitScale = Math.min(
      (clientWidth - 2 * PADDING) / width,
      (clientHeight - 2 * PADDING) / height,
    );
    const scale = fitScale * this.zoom;
    // Stays on whole pixels when it's centered, so that everything on top of the slide lines up
    const round = (size: number, space: number) =>
      isZoomed ? Math.round(size) : space - 2 * Math.round((space - size) / 2);
    this.element.style.width = `${round(width * scale, clientWidth)}px`;
    this.element.style.height = `${round(height * scale, clientHeight)}px`;
    this.measured = null;
    this.editor.overlay.showSelection();
  }

  /** Returns the size of one of the slide's pixels on the screen. */
  getCanvasScale(): number {
    return this.measure()?.scale ?? 1;
  }

  /** Returns where the pointer is on the slide. */
  getPoint({ clientX, clientY }: Pick<MouseEvent, "clientX" | "clientY">): Point {
    const measured = this.measure();
    const stageRect = measured?.stageRect ?? this.editor.overlay.element.getBoundingClientRect();
    const scale = measured?.scale ?? 1;
    return {
      x: (clientX - stageRect.left - (measured?.canvasRect.left ?? 0)) / scale,
      y: (clientY - stageRect.top - (measured?.canvasRect.top ?? 0)) / scale,
    };
  }

  /** Returns where a box on the slide is in the overlay, or null if there isn't a canvas yet. */
  getOverlayBounds({ height, width, x, y }: Bounds): Bounds | null {
    const measured = this.measure();
    if (measured === null) {
      return null;
    }
    const { canvasRect, scale } = measured;
    return {
      x: canvasRect.left + x * scale,
      y: canvasRect.top + y * scale,
      width: width * scale,
      height: height * scale,
    };
  }

  getDrawing(object: SlideObject): Drawing | undefined {
    return this.editor.session?.runtime.drawings.get(object);
  }

  /**
   * Measures where the canvas is. Showing the selection uses this for every object, so it's only
   * measured once a frame, unless the layout changes before then.
   */
  private measure(): Measurement | null {
    const { session } = this.editor;
    const canvas = session?.renderer.state.canvas;
    if (!canvas) {
      return null;
    }
    if (this.measured?.canvas !== canvas) {
      const canvasRect = canvas.getBoundingClientRect();
      this.measured = {
        canvas,
        canvasRect,
        stageRect: this.editor.overlay.element.getBoundingClientRect(),
        scale: canvasRect.width / session.presentation.size.width,
      };
      const measured = this.measured;
      requestAnimationFrame(() => {
        if (this.measured === measured) {
          this.measured = null;
        }
      });
    }
    return this.measured;
  }
}
