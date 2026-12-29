import { Contour, Edges, getContours, getEdges, mapContour } from "../../../../morph/contours";
import { OutlinedShape, ShapeStroke } from "../../../../morph/pieces";
import { BoundingBox } from "../../../../types/BoundingBox";
import { Color } from "../../../../types/Color";
import { Position } from "../../../../types/Position";
import { isPaintVisible, Paint, transformGradient } from "../../../../utils/gradient/paint";
import { Affine, IDENTITY, multiply, transformPoint } from "../../../../utils/layout/affine";
import type { PathCurve } from "../../../../utils/objects/path/getPathCurves";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { getTextContours } from "./getTextContours";
import { OutlinePath } from "./OutlinePath";
import { UnsupportedDrawingError } from "./UnsupportedDrawingError";

interface State {
  transform: Affine;
  clip: Edges | null;
  dashes: readonly number[];
  properties: Record<string, unknown>;
}

const DEFAULT_PROPERTIES: Readonly<Record<string, unknown>> = {
  fillStyle: "#000000",
  strokeStyle: "#000000",
  lineWidth: 1,
  lineCap: "butt",
  lineJoin: "miter",
  miterLimit: 10,
  lineDashOffset: 0,
  globalAlpha: 1,
  globalCompositeOperation: "source-over",
  font: "10px sans-serif",
  letterSpacing: "0px",
  textAlign: "start",
  textBaseline: "alphabetic",
};

/** Stands in for a canvas's gradient, whose colors can't be read back. */
class OutlineGradient {
  readonly stops: { readonly color: string; readonly position: number }[] = [];

  constructor(
    readonly start: Position,
    readonly end: Position,
  ) {}

  addColorStop(position: number, color: string): void {
    this.stops.push({ color, position });
  }
}

/** Properties that change how text looks, which measuring it needs too. */
export const TEXT_PROPERTIES = [
  ...["font", "letterSpacing", "textAlign", "textBaseline", "textRendering", "fontVariant"],
] as const;

/**
 * Stands in for a canvas, to keep the outlines of what's drawn instead of drawing it. That way, every
 * kind of object that can be drawn can also be morphed, with the same code. It throws an error if
 * something has no outlines, like an image.
 */
export class OutlineContext {
  readonly shapes: OutlinedShape[] = [];
  /** Only its size, since nothing can be drawn on it */
  readonly canvas: { readonly width: number; readonly height: number };
  private state: State;
  private readonly saved: State[] = [];
  private path = new OutlinePath();
  /** What was last filled, for a stroke of the same path to become part of */
  private lastFill: {
    shape: OutlinedShape;
    path: OutlinePath;
    stepCount: number;
    transform: Affine;
  } | null = null;
  private opacity = 1;

  private constructor(
    /** What the outlines will be drawn on */
    private readonly target: UnifiedCanvasContext,
    transform: Affine,
    clip: BoundingBox | null,
  ) {
    const { height, width } = target.context.canvas;
    this.canvas = { width, height };
    const edges: Edges | null = clip && [
      clip.origin.x,
      clip.origin.y,
      clip.origin.x + clip.size.width,
      clip.origin.y + clip.size.height,
    ];
    this.state = { transform, clip: edges, dashes: [], properties: { ...DEFAULT_PROPERTIES } };
  }

  /** Returns one that renderers can draw on. */
  static create(
    target: UnifiedCanvasContext,
    transform: Affine = IDENTITY,
    clip: BoundingBox | null = null,
  ): OutlineContext {
    // Any property can be set, like on a canvas, and goes along with `save` and `restore`
    return new Proxy(new OutlineContext(target, transform, clip), {
      get: (context, key, proxy) => {
        if (key in context) {
          return Reflect.get(context, key, proxy);
        }
        const { properties } = context.state;
        if (typeof key === "symbol" || key in properties) {
          return properties[key as string];
        }
        if (typeof (target.context as unknown as Record<string, unknown>)[key] === "function") {
          throw new UnsupportedDrawingError(`what \`${key}\` draws`);
        }
        return undefined;
      },
      set: (context, key, value, proxy) => {
        if (key in context) {
          return Reflect.set(context, key, value, proxy);
        }
        context.state.properties[key as string] = value;
        return true;
      },
    });
  }

  /** Makes everything that a function draws more transparent, without changing how it's drawn. */
  withOpacity(opacity: number, draw: () => void): void {
    const previous = this.opacity;
    this.opacity *= opacity;
    draw();
    this.opacity = previous;
  }

  save(): void {
    this.saved.push({ ...this.state, properties: { ...this.state.properties } });
  }

  restore(): void {
    this.state = this.saved.pop() ?? this.state;
  }

  transform(...[a, b, c, d, e, f]: Affine): void {
    this.state.transform = multiply(this.state.transform, [a, b, c, d, e, f]);
  }

  translate(x: number, y: number): void {
    this.transform(1, 0, 0, 1, x, y);
  }

  scale(x: number, y: number): void {
    this.transform(x, 0, 0, y, 0, 0);
  }

  rotate(angle: number): void {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    this.transform(cos, sin, -sin, cos, 0, 0);
  }

  getTransform(): Pick<DOMMatrix, "a" | "b" | "c" | "d" | "e" | "f"> {
    const [a, b, c, d, e, f] = this.state.transform;
    return { a, b, c, d, e, f };
  }

  setTransform(first: number | DOMMatrix2DInit = 1, ...rest: number[]): void {
    if (typeof first === "number") {
      const [b = 0, c = 0, d = 1, e = 0, f = 0] = rest;
      this.state.transform = [first, b, c, d, e, f];
      return;
    }
    const { a = 1, b = 0, c = 0, d = 1, e = 0, f = 0 } = first;
    this.state.transform = [a, b, c, d, e, f];
  }

  resetTransform(): void {
    this.state.transform = IDENTITY;
  }

  setLineDash(dashes: Iterable<number>): void {
    const list = [...dashes];
    // A canvas repeats an odd number of them
    this.state.dashes = list.length % 2 === 1 ? [...list, ...list] : list;
  }

  getLineDash(): number[] {
    return [...this.state.dashes];
  }

  measureText(text: string): TextMetrics {
    const { context } = this.target;
    context.save();
    context.resetTransform();
    this.copyTextStyle(context);
    const metrics = context.measureText(text);
    context.restore();
    return metrics;
  }

  beginPath(): void {
    this.path = new OutlinePath();
  }

  closePath(): void {
    this.path.closePath();
  }

  moveTo(...args: Parameters<OutlinePath["moveTo"]>): void {
    this.path.moveTo(...args);
  }

  lineTo(...args: Parameters<OutlinePath["lineTo"]>): void {
    this.path.lineTo(...args);
  }

  bezierCurveTo(...args: Parameters<OutlinePath["bezierCurveTo"]>): void {
    this.path.bezierCurveTo(...args);
  }

  quadraticCurveTo(...args: Parameters<OutlinePath["quadraticCurveTo"]>): void {
    this.path.quadraticCurveTo(...args);
  }

  arc(...args: Parameters<OutlinePath["arc"]>): void {
    this.path.arc(...args);
  }

  arcTo(...args: Parameters<OutlinePath["arcTo"]>): void {
    this.path.arcTo(...args);
  }

  ellipse(...args: Parameters<OutlinePath["ellipse"]>): void {
    this.path.ellipse(...args);
  }

  rect(...args: Parameters<OutlinePath["rect"]>): void {
    this.path.rect(...args);
  }

  roundRect(...args: Parameters<OutlinePath["roundRect"]>): void {
    this.path.roundRect(...args);
  }

  clip(...args: [path?: unknown, rule?: CanvasFillRule]): void {
    // Only the box around it is kept, which is all of it for a mask
    const contours = this.getContours(this.getPath(args[0]));
    const edges = getContourEdges(contours) ?? [0, 0, 0, 0];
    const { clip } = this.state;
    this.state.clip =
      clip === null
        ? edges
        : [
            Math.max(clip[0], edges[0]),
            Math.max(clip[1], edges[1]),
            Math.min(clip[2], edges[2]),
            Math.min(clip[3], edges[3]),
          ];
  }

  fill(...args: [path?: unknown, rule?: CanvasFillRule]): void {
    const path = this.getPath(args[0]);
    const fillRule = args.find((arg) => arg === "evenodd") ?? "nonzero";
    const shape = this.addShape(this.getContours(path), this.getPaint("fillStyle"), null, fillRule);
    this.lastFill = shape && {
      shape,
      path,
      stepCount: path.steps.length,
      transform: this.state.transform,
    };
  }

  stroke(path?: unknown): void {
    const outline = this.getPath(path);
    const { lineCap, lineDashOffset, lineJoin, lineWidth, miterLimit } = this.state
      .properties as unknown as CanvasRenderingContext2D;
    const [a, b, c, d] = this.state.transform;
    const scale = Math.sqrt(Math.abs(a * d - b * c));
    const color = this.getPaint("strokeStyle");
    if (color === null || lineWidth * scale === 0) {
      return;
    }
    const stroke: ShapeStroke = {
      color,
      width: lineWidth * scale,
      cap: lineCap,
      join: lineJoin,
      miterLimit,
      dashes: this.state.dashes.map((dash) => dash * scale),
      dashOffset: lineDashOffset * scale,
    };

    const { lastFill } = this;
    const lastShape = this.shapes.at(-1);
    // Only a stroke of what was just filled, with nothing drawn between, is part of the same shape
    const isSameShape =
      lastShape !== undefined &&
      lastShape === lastFill?.shape &&
      lastShape.stroke === null &&
      lastShape.opacity === this.getOpacity() &&
      lastFill?.path === outline &&
      lastFill.stepCount === outline.steps.length &&
      lastFill.transform.every((value, index) => value === this.state.transform[index]);
    if (isSameShape) {
      this.shapes[this.shapes.length - 1] = { ...lastShape, stroke };
    } else {
      this.addShape(this.getContours(outline), null, stroke);
    }
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    const path = new OutlinePath();
    path.rect(x, y, width, height);
    this.fill(path);
  }

  strokeRect(x: number, y: number, width: number, height: number): void {
    const path = new OutlinePath();
    path.rect(x, y, width, height);
    this.stroke(path);
  }

  fillText(text: string, x: number, y: number, maxWidth?: number): void {
    const color = this.getPaint("fillStyle");
    if (text.trim() === "" || color === null) {
      return;
    }
    if (maxWidth !== undefined) {
      throw new UnsupportedDrawingError("text that's squeezed to fit");
    }
    const words = getTextContours(text, this.target, (context) => this.copyTextStyle(context));
    if (words === null) {
      throw new UnsupportedDrawingError(`the text “${text}”`);
    }
    const transform = multiply(this.state.transform, [1, 0, 0, 1, x, y]);
    for (const letters of words) {
      this.addShape(
        letters.map((letter) => mapContour(letter, (point) => transformPoint(transform, point))),
        color,
        null,
      );
    }
  }

  private getPath(path: unknown): OutlinePath {
    if (path === undefined || typeof path === "string") {
      return this.path;
    }
    if (path instanceof OutlinePath) {
      return path;
    }
    throw new UnsupportedDrawingError("a `Path2D` that didn't come from `createPath2D`");
  }

  private getContours({ steps }: OutlinePath): Contour[] {
    return getContours(steps.map((step) => transformStep(step, this.state.transform)));
  }

  private getOpacity(): number {
    return this.opacity * (this.state.properties.globalAlpha as number);
  }

  private addShape(
    contours: readonly Contour[],
    fill: Paint | null,
    stroke: ShapeStroke | null,
    fillRule: CanvasFillRule = "nonzero",
  ): OutlinedShape | null {
    const { properties, clip } = this.state;
    const edges = getContourEdges(contours);
    const opacity = this.getOpacity();
    if ((fill === null && stroke === null) || edges === null || opacity === 0) {
      return null;
    }
    if (properties.globalCompositeOperation !== "source-over") {
      throw new UnsupportedDrawingError("something that isn't drawn on top of what's behind it");
    }
    const reach = (stroke?.width ?? 0) / 2;
    if (
      clip !== null &&
      (edges[2] + reach <= clip[0] ||
        edges[3] + reach <= clip[1] ||
        edges[0] - reach >= clip[2] ||
        edges[1] - reach >= clip[3])
    ) {
      return null;
    }
    const isCutOff =
      clip !== null &&
      (edges[0] - reach < clip[0] ||
        edges[1] - reach < clip[1] ||
        edges[2] + reach > clip[2] ||
        edges[3] + reach > clip[3]);
    const shape: OutlinedShape = {
      contours,
      fill,
      fillRule,
      stroke,
      opacity,
      clip: isCutOff ? getBox(clip) : null,
    };
    this.shapes.push(shape);
    return shape;
  }

  private copyTextStyle(context: CanvasRenderingContext2D): void {
    const { properties } = this.state;
    for (const key of TEXT_PROPERTIES) {
      if (properties[key] !== undefined) {
        Object.assign(context, { [key]: properties[key] });
      }
    }
  }

  /** Returns what a property is set to draw with, or `null` if it's transparent. */
  private getPaint(key: "fillStyle" | "strokeStyle"): Paint | null {
    const style = this.state.properties[key];
    if (typeof style !== "string" && !(style instanceof OutlineGradient)) {
      throw new UnsupportedDrawingError("a radial gradient or a pattern");
    }
    const paint =
      typeof style === "string"
        ? this.readColor(style)
        : transformGradient(this.state.transform, {
            start: style.start,
            end: style.end,
            stops: style.stops.map(({ color, position }) => ({
              color: this.readColor(color),
              position,
            })),
          });
    return isPaintVisible(paint) ? paint : null;
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): OutlineGradient {
    return new OutlineGradient({ x: x0, y: y0 }, { x: x1, y: y1 });
  }

  private readColor(style: string): Color {
    return readRgbColor(style) ?? this.readNamedColor(style);
  }

  /** Reads a color like `red`, which a canvas writes in one of two ways. */
  private readNamedColor(style: string): Color {
    const { context } = this.target;
    context.save();
    context.fillStyle = "#000000";
    context.fillStyle = style;
    const color = readRgbColor(String(context.fillStyle));
    context.restore();
    if (color === null) {
      throw new UnsupportedDrawingError(`the color ${style}`);
    }
    return color;
  }
}

function readRgbColor(style: string): Color | null {
  if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(style)) {
    return Color(style);
  }
  const numbers = /^rgba?\(([\d.,\se-]+)\)$/.exec(style)?.[1]?.split(",").map(Number);
  if (numbers === undefined || numbers.length < 3 || numbers.some(Number.isNaN)) {
    return null;
  }
  const [red, green, blue, alpha = 1] = numbers as [number, number, number, number?];
  return Color(red, green, blue, alpha);
}

function transformStep(step: PathCurve, transform: Affine): PathCurve {
  switch (step.type) {
    case "close":
      return step;
    case "cubic":
      return {
        type: "cubic",
        control1: transformPoint(transform, step.control1),
        control2: transformPoint(transform, step.control2),
        to: transformPoint(transform, step.to),
      };
    default:
      return { type: step.type, to: transformPoint(transform, step.to) };
  }
}

/** Returns the edges of the box around some outlines, or `null` if there aren't any. */
function getContourEdges(contours: readonly Contour[]): Edges | null {
  // Curves stay between their control points
  return contours.length === 0
    ? null
    : getEdges(contours.flatMap(({ curves }) => curves.flat() as Position[]));
}

function getBox([left, top, right, bottom]: Edges): BoundingBox {
  return { origin: { x: left, y: top }, size: { width: right - left, height: bottom - top } };
}
