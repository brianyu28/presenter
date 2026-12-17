import {
  EquationLayout,
  EquationPaint,
  EquationShape,
  EquationTransform,
} from "../types/EquationLayout";

/** The parts of MathJax's DOM adaptor that read the SVG it makes. */
export interface SvgReader<N> {
  kind(node: N): string;
  getAttribute(node: N, name: string): string | null | undefined;
  childNodes(node: N): N[];
  textContent(node: N): string;
}

interface Inherited {
  readonly transform: EquationTransform;
  readonly fill: EquationPaint;
  readonly stroke: EquationPaint;
  readonly strokeWidth: number;
  readonly fontFamily: string;
}

const IDENTITY: EquationTransform = [1, 0, 0, 1, 0, 0];

/** Color of errors in LaTeX, as MathJax's own styles show them. */
const ERROR_COLOR = "red";

/**
 * Converts the SVG that MathJax makes for an equation into shapes to draw, so that the equation can
 * be drawn in any color without loading it as an image.
 */
export function getEquationLayout<N>(reader: SvgReader<N>, svg: N): EquationLayout {
  const [left = 0, top = 0, width = 0, height = 0] = (reader.getAttribute(svg, "viewBox") ?? "")
    .split(/[\s,]+/)
    .map(Number);
  const shapes: EquationShape[] = [];
  let error: string | null = null;

  function visit(node: N, inherited: Inherited, isErrorPart: boolean): void {
    const kind = reader.kind(node);
    const attribute = (name: string) => reader.getAttribute(node, name) ?? null;
    // An error's background is sized for MathJax's guess at its message's width, which is often
    // wrong since the message is drawn with a system font, so it's left out
    if (
      kind === "#text" ||
      kind === "#comment" ||
      kind === "defs" ||
      kind === "title" ||
      attribute("data-background") === "true"
    ) {
      return;
    }

    error ??= attribute("data-mjx-error");

    let transform = inherited.transform;
    if (kind === "svg" && node !== svg) {
      transform = multiply(transform, [
        1,
        0,
        0,
        1,
        Number(attribute("x") ?? 0),
        Number(attribute("y") ?? 0),
      ]);
    }
    transform = multiply(transform, parseTransform(attribute("transform")));

    const fill = isErrorPart ? ERROR_COLOR : (attribute("fill") ?? inherited.fill);
    const stroke = isErrorPart ? ERROR_COLOR : (attribute("stroke") ?? inherited.stroke);
    const state: Inherited = {
      transform,
      fill: fill === "none" ? null : fill,
      stroke: stroke === "none" ? null : stroke,
      strokeWidth: Number(attribute("stroke-width") ?? inherited.strokeWidth),
      fontFamily:
        /font-family:\s*([^;]+)/.exec(attribute("style") ?? "")?.[1] ?? inherited.fontFamily,
    };

    const path = getShapePath(kind, attribute);
    if (path !== null) {
      shapes.push({
        transform,
        path,
        text: null,
        fill: state.fill,
        stroke: state.strokeWidth > 0 ? state.stroke : null,
        strokeWidth: state.strokeWidth,
      });
      return;
    }

    if (kind === "text") {
      const variant = attribute("data-variant") ?? "";
      const style = variant.includes("italic") ? "italic " : "";
      const weight = variant.includes("bold") ? "bold " : "";
      const family = attribute("font-family") ?? state.fontFamily;
      shapes.push({
        transform,
        path: null,
        text: {
          content: reader.textContent(node),
          font: `${style}${weight}${attribute("font-size") ?? "1000px"} ${family}`,
        },
        fill: state.fill,
        stroke: null,
        strokeWidth: 0,
      });
      return;
    }

    // An error's message is inside its group, and is colored like MathJax does
    const isError = reader.getAttribute(node, "data-mml-node") === "merror";
    for (const child of reader.childNodes(node)) {
      visit(child, state, isErrorPart || isError);
    }
  }

  visit(
    svg,
    {
      transform: IDENTITY,
      fill: "currentColor",
      stroke: "currentColor",
      strokeWidth: 0,
      fontFamily: "serif",
    },
    false,
  );
  return { left, top, width, height, shapes, error };
}

/** Returns path data for an SVG shape, or `null` if the element isn't a shape. */
function getShapePath(kind: string, attribute: (name: string) => string | null): string | null {
  const number = (name: string) => Number(attribute(name) ?? 0);
  switch (kind) {
    case "path":
      return attribute("d") ?? "";
    case "rect": {
      const [x, y, width, height] = [number("x"), number("y"), number("width"), number("height")];
      return `M${x} ${y}H${x + width}V${y + height}H${x}Z`;
    }
    case "line":
      return `M${number("x1")} ${number("y1")}L${number("x2")} ${number("y2")}`;
    case "ellipse":
    case "circle": {
      const [cx, cy] = [number("cx"), number("cy")];
      const rx = kind === "circle" ? number("r") : number("rx");
      const ry = kind === "circle" ? number("r") : number("ry");
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    case "polygon":
    case "polyline": {
      const points = (attribute("points") ?? "").trim();
      return points === "" ? "" : `M${points}${kind === "polygon" ? "Z" : ""}`;
    }
    default:
      return null;
  }
}

/** Parses an SVG `transform` attribute, such as `translate(10,0) scale(1,-1)`. */
function parseTransform(transform: string | null): EquationTransform {
  let result = IDENTITY;
  for (const [, name, args = ""] of (transform ?? "").matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const values = args
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    const [a = 0, b, c, d, e, f] = values;
    switch (name) {
      case "translate":
        result = multiply(result, [1, 0, 0, 1, a, b ?? 0]);
        break;
      case "scale":
        result = multiply(result, [a, 0, 0, b ?? a, 0, 0]);
        break;
      case "matrix":
        result = multiply(result, [a, b ?? 0, c ?? 0, d ?? 0, e ?? 0, f ?? 0]);
        break;
      case "rotate": {
        const radians = (a * Math.PI) / 180;
        const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
        const [x, y] = [b ?? 0, c ?? 0];
        result = multiply(result, [1, 0, 0, 1, x, y]);
        result = multiply(result, [cos, sin, -sin, cos, 0, 0]);
        result = multiply(result, [1, 0, 0, 1, -x, -y]);
        break;
      }
      case "skewX":
        result = multiply(result, [1, 0, Math.tan((a * Math.PI) / 180), 1, 0, 0]);
        break;
      case "skewY":
        result = multiply(result, [1, Math.tan((a * Math.PI) / 180), 0, 1, 0, 0]);
        break;
    }
  }
  return result;
}

function multiply(m: EquationTransform, n: EquationTransform): EquationTransform {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
