import type { Presentation } from "presenter";

/** What's needed to draw slides: the presentation, and the renderer in its page. */
export interface SlideSource {
  readonly presentation: Presentation;
  readonly renderer: {
    readonly state: { readonly canvas: HTMLCanvasElement | null };
    readonly props: { readonly scale: number };
    renderCanvas(
      canvas: HTMLCanvasElement,
      slideIndex: number,
      buildIndex: number,
      time: null,
      scale: number,
      resolution: number,
    ): void;
  };
}

/**
 * Draws how a slide looks at a build, or at its end, into a canvas, at a width in pixels. Throws if
 * the slide can't be drawn.
 */
export function drawSlide(
  { presentation, renderer }: SlideSource,
  slideIndex: number,
  canvas: HTMLCanvasElement,
  width: number,
  buildIndex = presentation.slides[slideIndex]?.animations.length ?? 0,
): void {
  const { size } = presentation;
  const resolution = width / size.width;
  // Canvases can only use fonts from their own page, so this draws in the presentation's first
  const source = renderer.state.canvas!.ownerDocument.createElement("canvas");
  renderer.renderCanvas(source, slideIndex, buildIndex, null, renderer.props.scale, resolution);
  canvas.width = Math.round(size.width * resolution);
  canvas.height = Math.round(size.height * resolution);
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
}
