import { getAnimationParts } from "presenter";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { getPathKey } from "../session/objects";
import type { Session } from "../session/PresentationFrame";
import { VISIBILITY_KEYS } from "../values";
import type { Bounds } from "./hitTesting";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const ARROW_SIZE = 8;
/** How different an object has to be at the start of a build to show it, in pixels on the screen. */
const MINIMUM_DIFFERENCE = 2;

/** Shows where the selected object starts out in the build, if it moves or changes size. */
export class MotionGhost {
  readonly box = createElement("div", { className: "ghost", hidden: true });
  /** An arrow from where the object starts to where it ends up */
  readonly path = document.createElementNS(SVG_NAMESPACE, "svg");
  /** What the start was last worked out for, since it takes drawing the slide again */
  private start: { session: Session; key: string; bounds: Bounds | null } | null = null;

  constructor(private readonly editor: Editor) {
    this.path.classList.add("motion-path");
  }

  update(): void {
    const { overlay, selection, session } = this.editor;
    const start = this.getStart();
    const end = (selection.main && session?.hitTester.getBounds(selection.main.object)) ?? null;
    const scale = this.editor.stage.getCanvasScale();
    const isDifferent =
      start !== null &&
      end !== null &&
      [start.x - end.x, start.y - end.y, start.width - end.width, start.height - end.height].some(
        (difference) => Math.abs(difference * scale) > MINIMUM_DIFFERENCE,
      );
    overlay.place(this.box, isDifferent ? start : null);
    this.path.replaceChildren(...(isDifferent ? this.createArrow(start, end) : []));
  }

  /**
   * Returns where the selected object is before the current build, or at the start of the slide if
   * that's what changes to it go to.
   */
  getStart(): Bounds | null {
    const { build, dragging, playback, position, preview, selection, session } = this.editor;
    const { buildIndex, slideIndex } = position;
    if (
      selection.main === null ||
      session === null ||
      // A reload can take away the slide that was on the screen
      this.editor.slide === null ||
      buildIndex === 0 ||
      dragging.isActive ||
      playback.isPlaying ||
      preview.isShowing
    ) {
      return null;
    }
    const { object, parents, path } = selection.main;
    const startIndex = build.isChangingStart ? 0 : buildIndex - 1;
    // Showing or hiding part of an object, like some of its text, doesn't move it
    const ancestry: unknown[] = [...parents, object];
    const isMoved = getAnimationParts(
      this.editor.slide!.animations.slice(startIndex, buildIndex),
    ).some(
      (animation) =>
        "object" in animation &&
        ancestry.includes(animation.object) &&
        Object.keys(animation.props).some((key) => !VISIBILITY_KEYS.includes(key)),
    );
    if (!isMoved) {
      return null;
    }
    const key = `${buildIndex}:${startIndex}:${getPathKey(path)}`;
    if (this.start?.session !== session || this.start.key !== key) {
      // The slide is drawn as it is before the build, then back again before it's on the screen
      session.renderer.renderSlide(slideIndex, startIndex);
      const bounds = session.hitTester.measureNow(object);
      session.renderer.renderSlide(slideIndex, buildIndex);
      this.start = { session, key, bounds };
    }
    return this.start.bounds;
  }

  private createArrow(start: Bounds, end: Bounds): SVGElement[] {
    const getCenter = (bounds: Bounds) => {
      const { height, width, x, y } = this.editor.stage.getOverlayBounds(bounds) ?? bounds;
      return { x: x + width / 2, y: y + height / 2 };
    };
    const from = getCenter(start);
    const to = getCenter(end);
    if (Math.hypot(to.x - from.x, to.y - from.y) < ARROW_SIZE) {
      return [];
    }
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const getCorner = (offset: number) =>
      `${to.x - ARROW_SIZE * Math.cos(angle + offset)},${to.y - ARROW_SIZE * Math.sin(angle + offset)}`;
    return [
      createSvgElement("line", { x1: from.x, y1: from.y, x2: to.x, y2: to.y }),
      createSvgElement("path", { d: `M${getCorner(0.5)}L${to.x},${to.y}L${getCorner(-0.5)}` }),
      createSvgElement("circle", { cx: from.x, cy: from.y, r: 3 }),
    ];
  }
}

function createSvgElement(tag: string, attributes: Record<string, string | number>): SVGElement {
  const element = document.createElementNS(SVG_NAMESPACE, tag) as SVGElement;
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value));
  }
  return element;
}
