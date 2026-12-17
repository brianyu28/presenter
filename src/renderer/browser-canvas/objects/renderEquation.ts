import type { Equation } from "../../../equation/Equation";
import type { EquationLayout, EquationPaint } from "../../../equation/types/EquationLayout";
import { Color } from "../../../types/Color";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getRgbStringForColor } from "../../../utils/color/getRgbStringForColor";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { UnifiedPath2D } from "../types/UnifiedPath2D";

type CreatePath2D = (path?: string) => UnifiedPath2D;

/** Each glyph's path, for each way of making paths, since equations reuse glyphs often. */
const pathsByCreator = new WeakMap<CreatePath2D, Map<string, UnifiedPath2D>>();

/** The size of an equation's placeholder, compared to its font size. */
const PLACEHOLDER_SIZE = 1.2;
const PLACEHOLDER_COLOR = Color(128, 128, 128, 0.35);
const PLACEHOLDER_MARK_COLOR = Color(128, 128, 128);

export const renderEquation: BrowserCanvasObjectRenderer<Equation> = ({
  ctx,
  object: equation,
  opacity,
  createPath2D,
}) => {
  const targetOpacity = equation.opacity * opacity;
  if (targetOpacity === 0) {
    return;
  }

  const typesetting = equation.typesetter.typeset(equation.latex, equation.display);
  switch (typesetting.status) {
    case "ready":
      drawLayout(ctx, equation, typesetting.layout, targetOpacity, createPath2D);
      return;
    case "failed":
      drawPlaceholder(ctx, equation, targetOpacity);
      return;
    case "loading":
      // The typesetter tells the renderer to draw again once the equation is ready
      return;
  }
};

/** Returns the size that an equation is drawn at on the slide. */
export function getEquationSize(equation: Equation, layout: EquationLayout): Size {
  const scale = equation.fontSize / 1000;
  return Size({ width: layout.width * scale, height: layout.height * scale });
}

function drawLayout(
  ctx: UnifiedCanvasContext,
  equation: Equation,
  layout: EquationLayout,
  opacity: number,
  createPath2D: CreatePath2D,
): void {
  const { origin } = getBoundingBox(
    Position({ x: equation.x, y: equation.y }),
    equation.anchor,
    getEquationSize(equation, layout),
  );
  const color = getRgbStringForColor(equation.color);
  const getPaint = (paint: EquationPaint) => (paint === "currentColor" ? color : paint);

  let paths = pathsByCreator.get(createPath2D);
  if (paths === undefined) {
    paths = new Map();
    pathsByCreator.set(createPath2D, paths);
  }

  const context = ctx.context;
  context.save();
  context.globalAlpha *= opacity;
  context.translate(origin.x, origin.y);
  context.scale(equation.fontSize / 1000, equation.fontSize / 1000);
  context.translate(-layout.left, -layout.top);

  for (const shape of layout.shapes) {
    const fill = getPaint(shape.fill);
    const stroke = getPaint(shape.stroke);
    context.save();
    context.transform(...shape.transform);

    if (shape.text !== null) {
      if (fill !== null) {
        context.font = shape.text.font;
        context.fillStyle = fill;
        context.fillText(shape.text.content, 0, 0);
      }
    } else if (shape.path !== null) {
      let path = paths.get(shape.path);
      if (path === undefined) {
        path = createPath2D(shape.path);
        paths.set(shape.path, path);
      }
      if (fill !== null) {
        context.fillStyle = fill;
        context.fill(path.path);
      }
      if (stroke !== null && shape.strokeWidth > 0) {
        context.strokeStyle = stroke;
        context.lineWidth = shape.strokeWidth;
        context.stroke(path.path);
      }
    }
    context.restore();
  }

  context.restore();
}

/** Shows where an equation would be when it can't be typeset, such as when MathJax is missing. */
function drawPlaceholder(ctx: UnifiedCanvasContext, equation: Equation, opacity: number): void {
  const side = equation.fontSize * PLACEHOLDER_SIZE;
  const { origin } = getBoundingBox(
    Position({ x: equation.x, y: equation.y }),
    equation.anchor,
    Size({ width: side, height: side }),
  );

  const context = ctx.context;
  context.save();
  context.fillStyle = getRgbStringForColor(PLACEHOLDER_COLOR, opacity);
  context.fillRect(origin.x, origin.y, side, side);
  context.fillStyle = getRgbStringForColor(PLACEHOLDER_MARK_COLOR, opacity);
  context.font = `bold ${side * 0.6}px sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText("?", origin.x + side / 2, origin.y + side / 2);
  context.restore();
}
