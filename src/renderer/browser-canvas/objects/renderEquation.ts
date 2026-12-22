import type { Equation } from "../../../equation/Equation";
import type { EquationLayout } from "../../../equation/types/EquationLayout";
import { Color } from "../../../types/Color";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getRgbStringForColor } from "../../../utils/color/getRgbStringForColor";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getEquationPlacement } from "../../../utils/objects/equation/equationGeometry";
import { getEquationTransition } from "../../../utils/objects/equation/equationTransition";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { drawEquationTransition } from "../utils/equation/drawEquationTransition";
import { EquationPainter } from "../utils/equation/EquationPainter";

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
    case "ready": {
      const { context } = ctx;
      context.save();
      context.globalAlpha *= targetOpacity;
      const painter = new EquationPainter(
        context,
        getRgbStringForColor(equation.color),
        createPath2D,
      );
      const from = getPreviousLayout(equation);
      if (from === null) {
        drawLayout(painter, equation, typesetting.layout);
      } else {
        drawEquationTransition(painter, equation, from, typesetting.layout);
      }
      context.restore();
      return;
    }
    case "failed":
      drawPlaceholder(ctx, equation, targetOpacity);
      return;
    case "loading":
      // The typesetter tells the renderer to draw again once the equation is ready
      return;
  }
};

/** Returns the layout that an equation is partway through changing from, if there is one. */
export function getPreviousLayout(equation: Equation): EquationLayout | null {
  const transition = getEquationTransition(equation);
  if (transition === null) {
    return null;
  }
  const { display, latex } = transition.from;
  const typesetting = equation.typesetter.typeset(latex, display);
  return typesetting.status === "ready" ? typesetting.layout : null;
}

function drawLayout(painter: EquationPainter, equation: Equation, layout: EquationLayout): void {
  const placement = getEquationPlacement(equation, layout);
  layout.shapes.forEach((shape) => painter.draw(shape, placement));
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
