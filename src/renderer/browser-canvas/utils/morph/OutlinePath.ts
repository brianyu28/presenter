import { Position } from "../../../../types/Position";
import type { PathCurve } from "../../../../utils/objects/path/getPathCurves";
import { getPathCurves } from "../../../../utils/objects/path/getPathCurves";
import { CanvasContextType, UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { UnifiedPath2D } from "../../types/UnifiedPath2D";
import { UnsupportedDrawingError } from "./UnsupportedDrawingError";

const QUARTER_TURN = Math.PI / 2;

/** Stands in for a `Path2D`, which can't be read, to keep the steps that it's made of. */
export class OutlinePath {
  readonly steps: PathCurve[] = [];
  private start: Position | null = null;
  private at: Position | null = null;

  constructor(path?: string) {
    if (path !== undefined) {
      const steps = getPathCurves(path);
      if (steps === null) {
        throw new UnsupportedDrawingError("a path that isn't valid");
      }
      this.steps.push(...steps);
    }
  }

  moveTo(x: number, y: number): void {
    this.start = this.at = { x, y };
    this.steps.push({ type: "move", to: this.at });
  }

  lineTo(x: number, y: number): void {
    if (this.at === null) {
      this.moveTo(x, y);
      return;
    }
    this.at = { x, y };
    this.steps.push({ type: "line", to: this.at });
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    if (this.at === null) {
      this.moveTo(x1, y1);
    }
    this.at = { x, y };
    const [control1, control2] = [
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ];
    this.steps.push({ type: "cubic", control1, control2, to: this.at });
  }

  quadraticCurveTo(x1: number, y1: number, x: number, y: number): void {
    const from = this.at ?? { x: x1, y: y1 };
    const toControl = (end: number, control: number) => end + ((control - end) * 2) / 3;
    this.bezierCurveTo(
      toControl(from.x, x1),
      toControl(from.y, y1),
      toControl(x, x1),
      toControl(y, y1),
      x,
      y,
    );
  }

  closePath(): void {
    if (this.at !== null) {
      this.steps.push({ type: "close" });
      this.at = this.start;
    }
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.moveTo(x, y);
    this.lineTo(x + width, y);
    this.lineTo(x + width, y + height);
    this.lineTo(x, y + height);
    this.closePath();
  }

  roundRect(x: number, y: number, width: number, height: number, radii: unknown = 0): void {
    const radius = Array.isArray(radii) && radii.length === 1 ? radii[0] : radii;
    if (typeof radius !== "number") {
      throw new UnsupportedDrawingError("a rectangle with corners that are different");
    }
    const size = Math.min(radius, Math.abs(width) / 2, Math.abs(height) / 2);
    this.moveTo(x + size, y);
    this.arcTo(x + width, y, x + width, y + height, size);
    this.arcTo(x + width, y + height, x, y + height, size);
    this.arcTo(x, y + height, x, y, size);
    this.arcTo(x, y, x + width, y, size);
    this.closePath();
  }

  arc(x: number, y: number, radius: number, start: number, end: number, isBack = false): void {
    this.ellipse(x, y, radius, radius, 0, start, end, isBack);
  }

  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    start: number,
    end: number,
    isBack = false,
  ): void {
    const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
    const place = (unitX: number, unitY: number): [number, number] => [
      x + cos * radiusX * unitX - sin * radiusY * unitY,
      y + sin * radiusX * unitX + cos * radiusY * unitY,
    ];
    const sweep = getSweep(start, end, isBack);
    const count = Math.max(1, Math.ceil(Math.abs(sweep) / QUARTER_TURN - 1e-9));
    const step = sweep / count;
    const handle = (4 / 3) * Math.tan(step / 4);
    this.lineTo(...place(Math.cos(start), Math.sin(start)));
    for (let i = 0; i < count; i++) {
      const [a, b] = [start + i * step, start + (i + 1) * step];
      this.bezierCurveTo(
        ...place(Math.cos(a) - handle * Math.sin(a), Math.sin(a) + handle * Math.cos(a)),
        ...place(Math.cos(b) + handle * Math.sin(b), Math.sin(b) - handle * Math.cos(b)),
        ...place(Math.cos(b), Math.sin(b)),
      );
    }
  }

  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    const from = this.at ?? { x: x1, y: y1 };
    const [inX, inY, inLength] = getDirection(from.x - x1, from.y - y1);
    const [outX, outY, outLength] = getDirection(x2 - x1, y2 - y1);
    const cross = inX * outY - inY * outX;
    if (radius === 0 || inLength === 0 || outLength === 0 || Math.abs(cross) < 1e-9) {
      this.lineTo(x1, y1);
      return;
    }
    const angle = Math.acos(Math.min(1, Math.max(-1, inX * outX + inY * outY)));
    const distance = radius / Math.tan(angle / 2);
    // How far the corner is from the curve's control points
    const reach = distance - radius * (4 / 3) * Math.tan((Math.PI - angle) / 4);
    this.lineTo(x1 + inX * distance, y1 + inY * distance);
    this.bezierCurveTo(
      x1 + inX * reach,
      y1 + inY * reach,
      x1 + outX * reach,
      y1 + outY * reach,
      x1 + outX * distance,
      y1 + outY * distance,
    );
  }

  addPath(path: unknown, transform?: unknown): void {
    if (!(path instanceof OutlinePath) || transform !== undefined) {
      throw new UnsupportedDrawingError("a path that's made of others");
    }
    this.steps.push(...path.steps);
    this.start = path.start;
    this.at = path.at;
  }
}

/** Returns how far around an arc goes, in the direction that it goes, like a canvas does. */
function getSweep(start: number, end: number, isBack: boolean): number {
  const turn = 2 * Math.PI;
  const angle = isBack ? start - end : end - start;
  const sweep = angle >= turn ? turn : ((angle % turn) + turn) % turn;
  return isBack ? -sweep : sweep;
}

function getDirection(x: number, y: number): [x: number, y: number, length: number] {
  const length = Math.hypot(x, y);
  return [x / length, y / length, length];
}

/** Makes paths for renderers to draw on an `OutlineContext`. */
export const createOutlinePath2D: Readonly<
  Record<UnifiedCanvasContext["type"], (path?: string) => UnifiedPath2D>
> = {
  [CanvasContextType.Browser]: (path) => ({ type: "browser", path: createPath(path) }),
  [CanvasContextType.Node]: (path) => ({ type: "node", path: createPath(path) }),
};

function createPath(path?: string): Path2D {
  return new OutlinePath(path) as unknown as Path2D;
}
