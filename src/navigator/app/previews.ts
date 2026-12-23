import { h, replace } from "../../live/pages/shared/dom";
import { ControllerState, slideTitle } from "../shared/ControllerState";
import type { NavigatorHost } from "./startNavigator";

export type Layout = "both" | "next";

export interface Previews {
  readonly element: HTMLElement;
  setLayout(layout: Layout): void;
  /** Sizes the previews to fill their space, then draws them. */
  fit(): void;
  /** Draws the current and next builds, like after live values change them. */
  draw(): void;
  /** Shows where the deck is, after it moves. */
  update(): void;
  destroy(): void;
}

/** The current build beside the next one, or only the next one. Clicking the next one goes to it. */
export function createPreviews(
  host: NavigatorHost,
  state: ControllerState,
  onNext: () => void,
): Previews {
  const { width, height } = host.presentation.size;
  const current = createPreview("current", h("div", { class: "nav-frame" }));
  const nextButton = h("button", {
    class: "nav-frame",
    type: "button",
    "aria-label": "Go to the next build",
    onclick: onNext,
  });
  const next = createPreview("next", nextButton);
  const both = [current, next];
  const element = h("div", { class: "nav-previews" }, current.figure, next.figure);
  let layout: Layout = "both";

  const resizeObserver = new ResizeObserver(() => fit());
  both.forEach(({ frame }) => resizeObserver.observe(frame));

  function fit(): void {
    // Previews only grow as wide as their column, so their row needn't be taller than that
    const heights = both.flatMap(({ caption, frame }) =>
      frame.clientWidth > 0
        ? [caption.offsetHeight + 6 + Math.ceil((frame.clientWidth / width) * height) + 1]
        : [],
    );
    // In a narrow window they're stacked, and the next build's row is smaller
    const isStacked = getComputedStyle(element).gridTemplateRows.split(" ").length > 1;
    const neededHeight =
      isStacked && heights.length === 2
        ? Math.ceil(heights[0]! * (1 + 1 / 1.6)) + 16
        : Math.max(0, ...heights);
    if (neededHeight > 0) {
      element.style.maxHeight = `${neededHeight}px`;
    }
    for (const { frame, canvas } of both) {
      const scale = Math.min(frame.clientWidth / width, frame.clientHeight / height);
      if (Number.isFinite(scale) && scale > 0) {
        canvas.style.width = `${Math.floor(width * scale)}px`;
        canvas.style.height = `${Math.floor(height * scale)}px`;
      }
    }
    draw();
  }

  function draw(): void {
    if (layout === "both" && current.canvas.clientWidth > 0) {
      host.draw(current.canvas, state.position ?? { slide: 0, build: 0 });
    }
    if (next.canvas.clientWidth > 0) {
      host.draw(next.canvas, state.remote?.next ?? null);
    }
  }

  function update(): void {
    const { deck, remote, position } = state;
    const upNext = remote?.next ?? null;
    nextButton.disabled = upNext === null;
    const builds = (slide: number) => deck?.slides[slide]?.builds ?? 1;
    current.setCaption(
      position === null
        ? null
        : builds(position.slide) > 1
          ? `Build ${position.build + 1} of ${builds(position.slide)}`
          : "",
    );
    next.setCaption(
      remote === null
        ? null
        : upNext === null
          ? "End of presentation"
          : upNext.slide === position?.slide
            ? `Build ${upNext.build + 1} of ${builds(upNext.slide)}`
            : `${upNext.slide + 1} · ${slideTitle(deck, upNext.slide)}`,
    );
    draw();
  }

  return {
    element,
    setLayout: (value) => {
      layout = value;
      element.dataset.layout = value;
      fit();
    },
    fit,
    draw,
    update,
    destroy: () => resizeObserver.disconnect(),
  };
}

function createPreview(kind: "current" | "next", frame: HTMLElement) {
  const canvas = h("canvas", { class: "nav-canvas" });
  const caption = h("figcaption", null);
  frame.append(canvas);
  const figure = h("figure", { class: `nav-preview ${kind}` }, caption, frame);
  const label = kind === "current" ? "Now" : "Next";
  return {
    canvas,
    caption,
    frame,
    figure,
    setCaption: (detail: string | null) =>
      replace(
        caption,
        h("span", { class: "eyebrow" }, label),
        detail === null ? null : h("span", { class: "caption-detail" }, detail),
      ),
  };
}
