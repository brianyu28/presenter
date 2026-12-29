import { getObjectChildren, type SlideObject } from "presenter";

import type { Drawing, Runtime } from "../../runtime/runtime";
import { getObjectKind } from "../session/objectKinds";
import { hasTextBox, type TextBoxValues } from "../text/textBox";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A rectangle on the slide, in the slide's pixels. */
export interface Bounds extends Point {
  readonly width: number;
  readonly height: number;
}

/** Width of the canvas used to measure objects, which trades accuracy for speed. */
const MEASURING_WIDTH = 960;
/** Distance from an object that still counts as pointing at it, in measuring canvas pixels. */
const HIT_RADIUS = 2;

/**
 * Finds where objects are by drawing each one on its own and looking at which pixels it covers, so
 * that it works for any kind of object.
 */
export class HitTester {
  private readonly boundsByObject = new Map<SlideObject, Bounds | null>();
  private readonly context: CanvasRenderingContext2D;

  constructor(
    private readonly runtime: Runtime,
    document: Document,
  ) {
    // Canvases can only use fonts from their own page, so this needs to be in the presentation's
    this.context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  }

  /** Forgets where objects are, which is needed after they change. */
  reset(): void {
    this.boundsByObject.clear();
  }

  /** Forgets where some objects are, and what's in them, after only they have changed. */
  forget(objects: readonly SlideObject[]): void {
    for (const object of objects) {
      this.boundsByObject.delete(object);
      this.forget(getObjectChildren(object));
    }
  }

  /** Measures an object as it's drawn now, without remembering it, like for a moment in a build. */
  measureNow(object: SlideObject): Bounds | null {
    const drawing = this.runtime.drawings.get(object);
    return drawing === undefined ? null : this.measure(drawing);
  }

  /** Returns the frontmost of some siblings at a point, given in the order they're drawn. */
  pick(objects: SlideObject[], point: Point): SlideObject | null {
    return (
      objects.findLast((object) => {
        const drawing = this.runtime.drawings.get(object);
        const bounds = this.getBounds(object);
        if (drawing === undefined || bounds === null || !isVisible(drawing)) {
          return false;
        }
        const isInside =
          point.x >= bounds.x &&
          point.x <= bounds.x + bounds.width &&
          point.y >= bounds.y &&
          point.y <= bounds.y + bounds.height;
        // Text and charts are mostly gaps, which are awkward to avoid
        return isInside && (getObjectKind(object).isPickedInBox || this.isDrawnAt(drawing, point));
      }) ?? null
    );
  }

  /** Returns the area that an object covers, or null if it isn't on the slide. */
  getBounds(object: SlideObject): Bounds | null {
    const cached = this.boundsByObject.get(object);
    if (cached !== undefined) {
      return cached;
    }
    const drawing = this.runtime.drawings.get(object);
    const bounds = drawing === undefined ? null : this.measure(drawing);
    this.boundsByObject.set(object, bounds);
    return bounds;
  }

  private measure(drawing: Drawing): Bounds | null {
    // Before Presenter.js 0.20, objects didn't have a place
    const { object, place } = drawing.args as Partial<Drawing["args"]>;
    if (object && place && getObjectKind(object).isMeasuredByBox) {
      const box = place.getBox();
      return box && transformBounds(drawing.drawnTransform, { ...box.origin, ...box.size });
    }

    const { slideSize } = drawing.args;
    const scale = MEASURING_WIDTH / slideSize.width;
    const width = MEASURING_WIDTH;
    const height = Math.ceil(slideSize.height * scale);
    const data = this.drawAlone(drawing, width, height, scale, { x: 0, y: 0 });
    if (data === null) {
      return null;
    }

    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] !== 0) {
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = y;
        }
      }
    }
    return right === -1
      ? null
      : {
          x: left / scale,
          y: top / scale,
          width: (right - left + 1) / scale,
          height: (bottom - top + 1) / scale,
        };
  }

  private isDrawnAt(drawing: Drawing, { x, y }: Point): boolean {
    const size = HIT_RADIUS * 2 + 1;
    const scale = MEASURING_WIDTH / drawing.args.slideSize.width;
    const origin = { x: x - HIT_RADIUS / scale, y: y - HIT_RADIUS / scale };
    const data = this.drawAlone(drawing, size, size, scale, origin);
    // What a spotlight cuts out can be left with an alpha of 1, which can't be seen
    return data !== null && data.some((value, index) => index % 4 === 3 && value > 1);
  }

  /** Draws an object on an empty canvas, and returns the canvas's pixels. */
  private drawAlone(
    { args, draw, drawnTransform: transform }: Drawing,
    width: number,
    height: number,
    scale: number,
    origin: Point,
  ): Uint8ClampedArray | null {
    const { context } = this;
    context.canvas.width = width;
    context.canvas.height = height;
    context.scale(scale, scale);
    context.translate(-origin.x, -origin.y);
    context.transform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f);

    const ctx = { type: args.ctx.type, context } as typeof args.ctx;
    try {
      draw({
        ...args,
        ctx,
        object: getMeasuredObject(args.object),
        opacity: 1,
        renderObject: (child, opacity, childCtx = ctx) =>
          args.renderObject(child, opacity, childCtx),
      });
      return context.getImageData(0, 0, width, height).data;
    } catch {
      return null;
    }
  }
}

/** Returns an object as it's measured, which can be different from how it looks. */
function getMeasuredObject(object: SlideObject): SlideObject {
  // Objects that haven't faded in yet can still be selected from the list of objects
  const shown = object.opacity === 0 ? { ...object, opacity: 1 } : object;
  // The gaps in a dashed line are part of it
  if ("dashLength" in object) {
    return { ...shown, dashLength: 0 } as SlideObject;
  }
  // Text with a box covers all of its box, even where the box isn't drawn
  return object.objectType === "Text" && hasTextBox(object as TextBoxValues)
    ? ({
        ...shown,
        backgroundColor: { red: 0, green: 0, blue: 0, alpha: 1 },
        borderWidth: 0,
      } as SlideObject)
    : shown;
}

/** Returns the smallest upright rectangle around one that's turned or scaled. */
function transformBounds(transform: DOMMatrix, { height, width, x, y }: Bounds): Bounds {
  const corners = [x, x + width].flatMap((cornerX) =>
    [y, y + height].map((cornerY) => transform.transformPoint({ x: cornerX, y: cornerY })),
  );
  const [left, top] = [
    Math.min(...corners.map((corner) => corner.x)),
    Math.min(...corners.map((corner) => corner.y)),
  ];
  return {
    x: left,
    y: top,
    width: Math.max(...corners.map((corner) => corner.x)) - left,
    height: Math.max(...corners.map((corner) => corner.y)) - top,
  };
}

export function isVisible({ args }: Drawing): boolean {
  return args.opacity * args.object.opacity > 0;
}
