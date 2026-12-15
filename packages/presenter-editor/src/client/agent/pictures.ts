import type { Bounds } from "../canvas/hitTesting";
import { createElement } from "../interface/dom";
import type { Session } from "../session/PresentationFrame";

/** How wide the pictures that agents get are at most, in pixels */
const AGENT_IMAGE_WIDTH = 960;
/** How wide pictures of slides in conversations are, in pixels */
const THUMBNAIL_WIDTH = 240;

/**
 * Returns a picture of what's showing, with a box around an area if there is one. Returns null if
 * the slide has something that the browser won't share.
 */
export function getSlideImage({ renderer }: Session, area: Bounds | null): string | null {
  const { canvas } = renderer.state;
  if (!canvas) {
    return null;
  }
  const scale = Math.min(1, AGENT_IMAGE_WIDTH / canvas.width);
  const copy = createElement("canvas", {
    width: Math.round(canvas.width * scale),
    height: Math.round(canvas.height * scale),
  });
  const context = copy.getContext("2d");
  context?.drawImage(canvas, 0, 0, copy.width, copy.height);
  if (context && area !== null) {
    context.strokeStyle = "#ff2d2d";
    context.lineWidth = Math.max(2, copy.width / 400);
    context.strokeRect(area.x * scale, area.y * scale, area.width * scale, area.height * scale);
  }
  try {
    return copy.toDataURL("image/png").split(",")[1] ?? null;
  } catch {
    return null;
  }
}

/** Returns a small picture of how a slide ends up, as a data URL. */
export function getThumbnail(session: Session | null, slideIndex: number): string | null {
  const canvas = session?.renderer.state.canvas;
  if (!session || !canvas) {
    return null;
  }
  const { presentation, renderer } = session;
  const { size, slides } = presentation;
  const buildIndex = slides[slideIndex]?.animations.length ?? 0;
  const resolution = THUMBNAIL_WIDTH / size.width;
  try {
    // Canvases can only use fonts from their own page, so this draws in the presentation's first
    const source = canvas.ownerDocument.createElement("canvas");
    const { scale } = renderer.props;
    renderer.renderCanvas(source, slideIndex, buildIndex, null, scale, resolution);
    const copy = createElement("canvas", {
      width: Math.round(size.width * resolution),
      height: Math.round(size.height * resolution),
    });
    copy.getContext("2d")?.drawImage(source, 0, 0, copy.width, copy.height);
    return copy.toDataURL("image/webp", 0.8);
  } catch {
    return null;
  }
}
