import { Size } from "../../../types/Size";

/** HTML that goes over or under a slide, and is positioned in the slide's own pixels. */
export interface SlideLayer {
  /** Covers the slide, and crops what goes past it */
  readonly host: HTMLElement;
  readonly content: HTMLElement;
}

export function createSlideLayer(): SlideLayer {
  const host = document.createElement("div");
  host.style.cssText = "position: absolute; inset: 0; overflow: clip; pointer-events: none;";
  const content = document.createElement("div");
  content.style.cssText = "position: absolute; left: 0; top: 0; transform-origin: 0 0;";
  host.append(content);
  return { host, content };
}

/** Keeps layers the same size as the presentation. Returns a function that stops doing so. */
export function fitSlideLayers(
  layers: readonly SlideLayer[],
  size: Size,
  container: HTMLElement,
  onResize: () => void = () => {},
): () => void {
  const resize = (width: number) => {
    for (const { content } of layers) {
      Object.assign(content.style, {
        width: `${size.width}px`,
        height: `${size.height}px`,
        transform: `scale(${width / size.width})`,
      });
    }
  };
  resize(container.clientWidth);
  if (typeof ResizeObserver === "undefined") {
    return () => {};
  }
  const observer = new ResizeObserver(([entry]) => {
    resize(entry?.contentRect.width ?? container.clientWidth);
    onResize();
  });
  observer.observe(container);
  return () => observer.disconnect();
}
