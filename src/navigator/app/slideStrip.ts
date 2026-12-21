import { h, replace } from "../../live/pages/shared/dom";
import { ControllerState } from "../shared/ControllerState";
import type { NavigatorHost } from "./startNavigator";

export interface SlideStrip {
  readonly element: HTMLElement;
  readonly isOpen: boolean;
  setOpen(isOpen: boolean): void;
  /** Marks the current slide, and scrolls to it, after the deck moves. */
  update(): void;
  destroy(): void;
}

/** A row of every slide, to jump to one. Thumbnails are drawn as they scroll into view. */
export function createSlideStrip(host: NavigatorHost, state: ControllerState): SlideStrip {
  const { presentation } = host;
  const strip = h("div", { class: "nav-strip", role: "list", "aria-label": "Slides" });
  const element = h(
    "nav",
    { class: "nav-strip-panel", "aria-label": "All slides", hidden: true },
    strip,
  );
  /** The slide that's marked, or -1 to mark it again. */
  let marked = -1;

  const thumbnailObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const canvas = entry.target as HTMLCanvasElement;
          thumbnailObserver.unobserve(canvas);
          host.draw(canvas, { slide: Number(canvas.dataset.slide), build: 0 });
        }
      }
    },
    { root: strip, rootMargin: "0px 400px" },
  );

  function build(): void {
    const { width, height } = presentation.size;
    replace(
      strip,
      presentation.slides.map((slide, index) => {
        const canvas = h("canvas", { class: "thumb-canvas", "data-slide": String(index) });
        canvas.style.aspectRatio = `${width} / ${height}`;
        thumbnailObserver.observe(canvas);
        return h(
          "button",
          {
            class: "thumb",
            type: "button",
            role: "listitem",
            onclick: () => state.command({ action: "goto", slide: index, build: 0 }),
          },
          canvas,
          h(
            "span",
            { class: "thumb-label" },
            h("span", { class: "thumb-number" }, String(index + 1)),
            slide.title || null,
          ),
        );
      }),
    );
  }

  function update(): void {
    const slide = state.position?.slide ?? -1;
    if (slide === marked || element.hidden) {
      return;
    }
    marked = slide;
    Array.from(strip.children).forEach((thumb, index) => {
      thumb.toggleAttribute("aria-current", index === slide);
    });
    strip.children[slide]?.scrollIntoView({ block: "nearest", inline: "center" });
  }

  return {
    element,
    get isOpen() {
      return !element.hidden;
    },
    setOpen: (isOpen) => {
      element.hidden = !isOpen;
      if (isOpen && strip.childElementCount === 0) {
        build();
      }
      marked = -1;
      update();
    },
    update,
    destroy: () => thumbnailObserver.disconnect(),
  };
}
