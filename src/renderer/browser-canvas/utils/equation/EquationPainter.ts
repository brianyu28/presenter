import type {
  EquationPaint,
  EquationShape,
  EquationTransform,
} from "../../../../equation/types/EquationLayout";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { UnifiedPath2D } from "../../types/UnifiedPath2D";

type CreatePath2D = (path?: string) => UnifiedPath2D;

/** Each glyph's path, for each way of making paths, since equations reuse glyphs often. */
const pathsByCreator = new WeakMap<CreatePath2D, Map<string, UnifiedPath2D>>();

/** Draws the shapes of a typeset equation, in the equation's color. */
export class EquationPainter {
  private readonly paths: Map<string, UnifiedPath2D>;

  constructor(
    private readonly context: UnifiedCanvasContext["context"],
    private readonly color: string,
    private readonly createPath2D: CreatePath2D,
  ) {
    this.paths = pathsByCreator.get(createPath2D) ?? new Map();
    pathsByCreator.set(createPath2D, this.paths);
  }

  /** Draws a shape in a layout that's placed on the slide by a transform. */
  draw(shape: EquationShape, placement: EquationTransform, opacity = 1): void {
    if (opacity <= 0) {
      return;
    }
    const { context } = this;
    const fill = this.getPaint(shape.fill);
    const stroke = this.getPaint(shape.stroke);
    context.save();
    context.globalAlpha *= Math.min(opacity, 1);
    context.transform(...placement);
    context.transform(...shape.transform);
    if (shape.clip !== undefined) {
      context.beginPath();
      context.rect(...shape.clip);
      context.clip();
    }

    if (shape.text !== null) {
      if (fill !== null) {
        context.font = shape.text.font;
        context.fillStyle = fill;
        context.fillText(shape.text.content, 0, 0);
      }
    } else if (shape.path !== null) {
      const { path } = this.getPath(shape.path);
      if (fill !== null) {
        context.fillStyle = fill;
        context.fill(path);
      }
      if (stroke !== null && shape.strokeWidth > 0) {
        context.strokeStyle = stroke;
        context.lineWidth = shape.strokeWidth;
        context.stroke(path);
      }
    }
    context.restore();
  }

  /** Fills a path that's placed on the slide by a transform, such as one partway through a morph. */
  fillPath(path: Path2D, paint: EquationPaint, placement: EquationTransform, opacity = 1): void {
    const fill = this.getPaint(paint);
    if (opacity <= 0 || fill === null) {
      return;
    }
    const { context } = this;
    context.save();
    context.globalAlpha *= Math.min(opacity, 1);
    context.transform(...placement);
    context.fillStyle = fill;
    context.fill(path);
    context.restore();
  }

  /** Returns a new path, for the way that paths are made here. */
  createPath(): Path2D {
    return this.createPath2D().path;
  }

  private getPaint(paint: EquationPaint): string | null {
    return paint === "currentColor" ? this.color : paint;
  }

  private getPath(pathData: string): UnifiedPath2D {
    let path = this.paths.get(pathData);
    if (path === undefined) {
      path = this.createPath2D(pathData);
      this.paths.set(pathData, path);
    }
    return path;
  }
}
