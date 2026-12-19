import type { SlideObject } from "presenter";

import type { Point } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import { measureThree, ThreeMeasurement } from "./measuring";
import { isPlacedInThree } from "./threeApi";
import { dragValues, FINE_FACTOR, GetDraggedValues, roundValue } from "./valueDrag";

const SVG = "http://www.w3.org/2000/svg";

/** How long the arrows for moving are, in pixels on the screen */
const ARROW_LENGTH = 80;
/** How big the rings for turning are, in pixels on the screen */
const RING_RADIUS = 56;
/** How far the handle for scaling is from the middle, up and to the right, in pixels */
const SCALE_HANDLE_DISTANCE = 64;
/** The smallest that dragging can scale something to */
const MINIMUM_SCALE = 0.01;
/**
 * Axes that point almost straight at the screen can't be dragged along, so aren't shown, compared
 * with the longest one.
 */
const MINIMUM_AXIS_LENGTH = 0.15;
const AXES = [
  { name: "X", color: "#e5484d" },
  { name: "Y", color: "#30a46c" },
  { name: "Z", color: "#0090ff" },
] as const;

/**
 * Arrows, rings, and a square on a selected object in a 3D scene, to move it along its axes, turn
 * it around them, and scale it by dragging, like in 3D apps. Holding Option makes finer changes.
 * The changes go to the same properties as the panel's fields.
 */
export class ThreeHandles {
  readonly element = document.createElementNS(SVG, "svg");
  /** The property that's being dragged, whose handle stays highlighted as the handles follow */
  private activeKey: string | null = null;

  constructor(private readonly editor: Editor) {
    this.element.classList.add("three-handles");
  }

  /** Shows handles for what's selected, if it's in a 3D scene, including while it's dragged. */
  /** Places the handles for what's selected, given how it measures if that's known already. */
  update(given?: ThreeMeasurement | null): void {
    const { playback, selection, stage } = this.editor;
    const object = selection.main?.object ?? null;
    const measured =
      object !== null && isPlacedInThree(object) && !playback.isPlaying
        ? given === undefined
          ? measureThree(this.editor, object)
          : given
        : null;
    const origin = measured && stage.getOverlayBounds({ ...measured.origin, width: 0, height: 0 });
    if (object === null || measured === null || origin == null) {
      this.hide();
      return;
    }
    const scale = stage.getCanvasScale();
    const center = { x: origin.x, y: origin.y };
    const axes = measured.axes.map(({ x, y }) => ({ x: x * scale, y: y * scale }));
    // The axes keep how long they look compared with each other, so the handles are drawn in
    // perspective, with the longest one at full size
    const longest = Math.max(...axes.map(getLength), 1e-9);
    const directions = axes.map(({ x, y }) => ({ x: x / longest, y: y / longest }));

    const handles: SVGElement[] = [];
    AXES.forEach(({ color, name }, index) => {
      // The ring for turning around an axis is in the plane of the other two
      const [first, second] = [directions[(index + 1) % 3]!, directions[(index + 2) % 3]!];
      // A ring that's seen almost edge on would be too thin to grab
      const area = first.x * second.y - first.y * second.x;
      if (Math.abs(area) < MINIMUM_AXIS_LENGTH * MINIMUM_AXIS_LENGTH) {
        return;
      }
      const points = Array.from({ length: 49 }, (_, step) => {
        const angle = (step / 48) * Math.PI * 2;
        const x = center.x + RING_RADIUS * (Math.cos(angle) * first.x + Math.sin(angle) * second.x);
        const y = center.y + RING_RADIUS * (Math.cos(angle) * first.y + Math.sin(angle) * second.y);
        return `${x},${y}`;
      });
      const key = `rotation${name}`;
      const ring = this.createHandle("three-ring", key, color, `Drag to turn around ${name}`, [
        createSvg("polyline", { points: points.join(" "), class: "three-hit" }),
        createSvg("polyline", { points: points.join(" "), class: "three-stroke" }),
      ]);
      // Turning one way or the other depends on which way the ring faces
      const sign = Math.sign(area);
      ring.addEventListener("pointerdown", (event) =>
        this.startDrag(event, object, key, (start) => this.turn(key, start, center, sign)),
      );
      handles.push(ring);
    });
    AXES.forEach(({ color, name }, index) => {
      const direction = directions[index]!;
      const axis = axes[index]!;
      if (getLength(direction) < MINIMUM_AXIS_LENGTH) {
        return;
      }
      const end = {
        x: center.x + direction.x * ARROW_LENGTH,
        y: center.y + direction.y * ARROW_LENGTH,
      };
      const line = { x1: center.x, y1: center.y, x2: end.x, y2: end.y };
      const key = name.toLowerCase();
      const arrow = this.createHandle("three-arrow", key, color, `Drag to move along ${name}`, [
        createSvg("line", { ...line, class: "three-hit" }),
        createSvg("line", { ...line, class: "three-stroke" }),
        createSvg("circle", { cx: end.x, cy: end.y, r: 6, fill: color }),
      ]);
      arrow.addEventListener("pointerdown", (event) =>
        this.startDrag(event, object, key, (start) => this.move(key, start, axis)),
      );
      handles.push(arrow);
    });
    const corner = {
      x: center.x + SCALE_HANDLE_DISTANCE * Math.SQRT1_2,
      y: center.y - SCALE_HANDLE_DISTANCE * Math.SQRT1_2,
    };
    const scaleHandle = this.createHandle("three-scale", "scale", "currentColor", "Drag to scale", [
      createSvg("rect", {
        x: corner.x - 10,
        y: corner.y - 10,
        width: 20,
        height: 20,
        class: "three-hit",
      }),
      createSvg("rect", { x: corner.x - 5, y: corner.y - 5, width: 10, height: 10 }),
    ]);
    scaleHandle.addEventListener("pointerdown", (event) =>
      this.startDrag(event, object, "scale", (start) => this.scale(start, center)),
    );
    handles.push(scaleHandle);
    handles.push(createSvg("circle", { cx: center.x, cy: center.y, r: 3, class: "three-origin" }));
    this.element.replaceChildren(...handles);
    this.element.style.display = "";
  }

  hide(): void {
    if (this.activeKey === null) {
      this.element.style.display = "none";
    }
  }

  private createHandle(
    className: string,
    key: string,
    color: string,
    title: string,
    children: SVGElement[],
  ): SVGElement {
    const handle = createSvg("g", { class: className, color });
    handle.classList.toggle("active", key === this.activeKey);
    handle.append(
      createSvg("title", {}, `${title}, or hold Option to make finer changes`),
      ...children,
    );
    return handle;
  }

  /** Drags a handle to change a property, if nothing else is changing the code. */
  private startDrag(
    event: PointerEvent,
    object: SlideObject,
    key: string,
    getDrag: (start: number) => GetDraggedValues,
  ): void {
    if (event.button !== 0) {
      return;
    }
    // The press is on the handle, rather than on what's under it
    event.preventDefault();
    event.stopPropagation();
    const { edits, source } = this.editor;
    const start = Number(source.getEditedState(object)[key]);
    if (edits.isBusy || !Number.isFinite(start)) {
      return;
    }
    this.activeKey = key;
    dragValues(this.editor, event, object, getDrag(start), () => (this.activeKey = null));
  }

  /** Moves an object along an axis, as far as the pointer moves along it on the screen. */
  private move(key: string, start: number, axis: Point): GetDraggedValues {
    const perUnit = axis.x * axis.x + axis.y * axis.y;
    let total = 0;
    return (pointer, previous, { altKey: isFine }) => {
      const distance = (pointer.x - previous.x) * axis.x + (pointer.y - previous.y) * axis.y;
      total += (distance / perUnit) * (isFine ? FINE_FACTOR : 1);
      return { [key]: roundValue(start + total, 2, isFine) };
    };
  }

  /** Turns an object around an axis, as far as the pointer goes around its middle. */
  private turn(key: string, start: number, center: Point, sign: number): GetDraggedValues {
    const getAngle = this.getAngleFrom(center);
    let total = 0;
    return (pointer, previous, { altKey: isFine }) => {
      // Going past half a turn would otherwise jump back by a whole one
      let change = getAngle(pointer) - getAngle(previous);
      change -= Math.round(change / (Math.PI * 2)) * Math.PI * 2;
      total += change * (isFine ? FINE_FACTOR : 1);
      // Whole degrees, or tenths while holding Option
      return { [key]: roundValue(start + (sign * total * 180) / Math.PI, 0, isFine) };
    };
  }

  /** Scales an object by how much further from its middle the pointer gets. */
  private scale(start: number, center: Point): GetDraggedValues {
    const { left, top } = this.element.getBoundingClientRect();
    const getDistance = ({ x, y }: Point) => Math.hypot(x - left - center.x, y - top - center.y);
    let total = 1;
    return (pointer, previous, { altKey: isFine }) => {
      const ratio = getDistance(pointer) / Math.max(getDistance(previous), 1);
      total *= ratio ** (isFine ? FINE_FACTOR : 1);
      return { scale: Math.max(MINIMUM_SCALE, roundValue(start * total, 2, isFine)) };
    };
  }

  /** Returns a function for the angle of a point on the screen around a point in the handles. */
  private getAngleFrom(center: Point): (point: Point) => number {
    const { left, top } = this.element.getBoundingClientRect();
    return ({ x, y }) => Math.atan2(y - top - center.y, x - left - center.x);
  }
}

function getLength({ x, y }: Point): number {
  return Math.hypot(x, y);
}

function createSvg(
  name: string,
  attributes: Record<string, string | number>,
  text?: string,
): SVGElement {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}
