import { multiplyTransforms } from "../../utils/objects/equation/equationGeometry";
import {
  EquationClip,
  EquationKey,
  EquationLayout,
  EquationPaint,
  EquationPart,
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
  /** The area that shapes show in, if part of them is cut off */
  readonly clip: Box | null;
  readonly isErrorPart: boolean;
  /** The kind of formula that this is in, like `mfrac` for a fraction */
  readonly role: string;
  readonly base: number | null;
  readonly keys: readonly EquationKey[];
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** A shape that's part of an operator, like one end of a tall bracket. */
interface Piece {
  readonly name: string;
  readonly shape: number;
}

/** Where `\key` keeps the keys that it gives an element, with a line for each. */
export const KEYS_ATTRIBUTE = "data-presenter-keys";

const IDENTITY: EquationTransform = [1, 0, 0, 1, 0, 0];

/** Color of errors in LaTeX, as MathJax's own styles show them. */
const ERROR_COLOR = "red";

/** Width of the lines in tables, and the length of their dashes, as in MathJax's own styles. */
const TABLE_LINE_WIDTH = 70;
const DASH_LENGTH = 140;

/** Formulas whose parts after the first are attached to it, like exponents and accents. */
const ATTACHED_ROLES: ReadonlySet<string> = new Set([
  "msup",
  "msub",
  "msubsup",
  "munder",
  "mover",
  "munderover",
]);

/**
 * The character that a tall or wide operator is, like a bracket or root, by a character that only
 * its pieces have.
 */
const CHARACTER_BY_PIECE: Readonly<Record<string, string>> = {
  "239B": "28",
  "239E": "29",
  "23A1": "5B",
  "23A4": "5D",
  "23A7": "7B",
  "23AB": "7D",
  "23B7": "221A",
  "23DE": "23DE",
  "23DF": "23DF",
  "2223": "7C",
};

/**
 * Converts the SVG that MathJax makes for an equation into shapes to draw, so that the equation can
 * be drawn in any color without loading it as an image.
 */
export function getEquationLayout<N>(reader: SvgReader<N>, svg: N): EquationLayout {
  // An equation with a tag, like `\tag{1}`, is as wide as the page it's on, so its SVG says how much
  // room it needs at least rather than how large it is
  const fullWidthBox = (reader.getAttribute(svg, "viewBox") ?? null) === null;
  const [left = 0, top = 0, width = 0, height = 0] = getNumbers(
    reader.getAttribute(svg, fullWidthBox ? "data-mjx-viewBox" : "viewBox"),
  );
  const shapes: EquationShape[] = [];
  const parts: EquationPart[] = [];
  const getKey = createKeyReader();
  let error: string | null = null;
  /** The shapes so far of the operator that's being read, which are all one part */
  let pieces: Piece[] | null = null;

  function addShape(shape: EquationShape, name: string, inherited: Inherited): void {
    shapes.push(shape);
    // Spaces have nothing to draw
    if (shape.path === "") {
      return;
    }
    const piece: Piece = { name, shape: shapes.length - 1 };
    if (pieces !== null) {
      pieces.push(piece);
    } else {
      addPart([piece], inherited);
    }
  }

  function addPart(partPieces: readonly Piece[], { base, keys }: Inherited): void {
    const names = Array.from(new Set(partPieces.map(({ name }) => name)));
    parts.push({
      name: names.map((name) => CHARACTER_BY_PIECE[name]).find(Boolean) ?? names.join(" "),
      shapes: partPieces.map(({ shape }) => shape),
      base,
      keys,
    });
  }

  function visit(node: N, inherited: Inherited): void {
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

    let { clip, transform } = inherited;
    if (kind === "svg" && node !== svg) {
      ({ clip, transform } = enterNestedSvg(
        attribute,
        transform,
        clip,
        fullWidthBox ? { left, width } : null,
      ));
    }
    transform = multiplyTransforms(transform, parseTransform(attribute("transform")));

    const { isErrorPart } = inherited;
    const role = attribute("data-mml-node");
    const fill = isErrorPart ? ERROR_COLOR : (attribute("fill") ?? inherited.fill);
    const stroke = isErrorPart ? ERROR_COLOR : (attribute("stroke") ?? inherited.stroke);
    const state: Inherited = {
      transform,
      fill: fill === "none" ? null : fill,
      stroke: stroke === "none" ? null : stroke,
      strokeWidth: Number(attribute("stroke-width") ?? inherited.strokeWidth),
      fontFamily:
        /font-family:\s*([^;]+)/.exec(attribute("style") ?? "")?.[1] ?? inherited.fontFamily,
      clip,
      // An error's message is inside its group, and is colored like MathJax does
      isErrorPart: isErrorPart || role === "merror",
      role: role ?? inherited.role,
      base: inherited.base,
      keys: [...inherited.keys, ...(attribute(KEYS_ATTRIBUTE)?.split("\n").map(getKey) ?? [])],
    };

    const path = getShapePath(kind, attribute);
    if (path !== null) {
      const paint = getTablePaint(kind, attribute, state) ?? {
        path,
        fill: state.fill,
        stroke: state.strokeWidth > 0 ? state.stroke : null,
        strokeWidth: state.strokeWidth,
      };
      addShape(
        {
          transform,
          text: null,
          ...paint,
          ...(clip !== null && { clip: getClip(clip, transform) }),
        },
        kind === "path" ? (attribute("data-c") ?? path) : `line:${state.role}`,
        state,
      );
      return;
    }

    if (kind === "text") {
      const variant = attribute("data-variant") ?? "";
      const style = variant.includes("italic") ? "italic " : "";
      const weight = variant.includes("bold") ? "bold " : "";
      const family = attribute("font-family") ?? state.fontFamily;
      const content = reader.textContent(node);
      addShape(
        {
          transform,
          path: null,
          text: {
            content,
            font: `${style}${weight}${attribute("font-size") ?? "1000px"} ${family}`,
          },
          fill: state.fill,
          stroke: null,
          strokeWidth: 0,
        },
        `text:${content}`,
        state,
      );
      return;
    }

    if (role !== "mo" || pieces !== null) {
      visitChildren(node, role, state);
      return;
    }
    const operatorPieces: Piece[] = [];
    pieces = operatorPieces;
    visitChildren(node, role, state);
    pieces = null;
    if (operatorPieces.length > 0) {
      addPart(operatorPieces, state);
    }
  }

  function visitChildren(node: N, role: string | null, state: Inherited): void {
    const isRoot = role === "msqrt" || role === "mroot";
    let first: number | null = null;
    reader.childNodes(node).forEach((child, index) => {
      // A root's line and index are attached to its sign, but what's inside it isn't
      const isAttached = isRoot
        ? reader.kind(child) === "rect" || (role === "mroot" && index === 1)
        : role !== null && ATTACHED_ROLES.has(role);
      const partCount = parts.length;
      visit(child, isAttached && first !== null ? { ...state, base: first } : state);
      if (index === 0 && parts.length > partCount) {
        first = parts.length - 1;
      }
    });
  }

  visit(svg, {
    transform: IDENTITY,
    fill: "currentColor",
    stroke: "currentColor",
    strokeWidth: 0,
    fontFamily: "serif",
    clip: null,
    isErrorPart: false,
    role: "",
    base: null,
    keys: [],
  });
  return { left, top, width, height, shapes, parts, error };
}

/**
 * Returns what reads the keys that `\key` gives to elements, like `name#3`. The number is different
 * for each `\key` in the LaTeX, which is counted here from the first with the same name.
 */
function createKeyReader(): (text: string) => EquationKey {
  const idsByName = new Map<string, string[]>();
  return (text) => {
    const end = text.lastIndexOf("#");
    const [name, id] = [text.slice(0, end), text.slice(end + 1)];
    const ids = idsByName.get(name) ?? [];
    idsByName.set(name, ids);
    if (!ids.includes(id)) {
      ids.push(id);
    }
    return { name, use: ids.indexOf(id) };
  };
}

function getNumbers(text: string | null | undefined): number[] {
  return text
    ? text
        .trim()
        .split(/[\s,]+/)
        .map(Number)
    : [];
}

/**
 * Returns how an SVG inside the equation's is placed. Tall brackets and long arrows have them for
 * pieces that are stretched until they're too long, with their ends cut off by the SVG's edges.
 */
function enterNestedSvg(
  attribute: (name: string) => string | null,
  outerTransform: EquationTransform,
  outerClip: Box | null,
  /** The room that an equation with a tag has, which its SVGs place the equation and the tag in. */
  room: { left: number; width: number } | null,
): { transform: EquationTransform; clip: Box | null } {
  const [x, y] = [Number(attribute("x") ?? 0), Number(attribute("y") ?? 0)];
  const [viewLeft = 0, viewTop = 0, viewWidth = 0, viewHeight = 0] = getNumbers(
    attribute("viewBox"),
  );
  const width = Number(attribute("width") ?? NaN);
  const height = Number(attribute("height") ?? NaN);
  // Sizes like 100% are for what's around the equation on a web page
  if (!(viewWidth > 0 && viewHeight > 0 && width > 0 && height > 0)) {
    // The equation is in the middle of its room and the tag is at an edge of it
    const side = /^x(Min|Mid|Max)/.exec(attribute("preserveAspectRatio") ?? "")?.[1];
    const along = side === "Min" ? 0 : side === "Max" ? 1 : 0.5;
    const shift =
      room === null || side === undefined
        ? 0
        : room.left + room.width * along - (viewLeft + viewWidth * along);
    return {
      transform: multiplyTransforms(outerTransform, [1, 0, 0, 1, x + shift, y]),
      clip: outerClip,
    };
  }
  const [scaleX, scaleY] = [width / viewWidth, height / viewHeight];
  return {
    transform: multiplyTransforms(outerTransform, [
      scaleX,
      0,
      0,
      scaleY,
      x - viewLeft * scaleX,
      y - viewTop * scaleY,
    ]),
    clip: getTransformedBox(outerTransform, {
      left: x,
      top: y,
      right: x + width,
      bottom: y + height,
    }),
  };
}

/** Returns where a box is after a transform that doesn't rotate it. */
function getTransformedBox([a, , , d, e, f]: EquationTransform, box: Box): Box {
  const [x1, x2] = [a * box.left + e, a * box.right + e];
  const [y1, y2] = [d * box.top + f, d * box.bottom + f];
  return {
    left: Math.min(x1, x2),
    top: Math.min(y1, y2),
    right: Math.max(x1, x2),
    bottom: Math.max(y1, y2),
  };
}

/** Returns an area in the coordinates of a shape that has a transform. */
function getClip(clip: Box, [a, , , d, e, f]: EquationTransform): EquationClip {
  const { left, top, right, bottom } = getTransformedBox(
    [1 / a, 0, 0, 1 / d, -e / a, -f / d],
    clip,
  );
  return [left, top, right - left, bottom - top];
}

/**
 * Returns how to draw a line between a table's cells or around it, or `null` for any other shape.
 * MathJax leaves how these look to its styles for web pages.
 */
function getTablePaint(
  kind: string,
  attribute: (name: string) => string | null,
  { stroke }: Inherited,
): Pick<EquationShape, "path" | "fill" | "stroke" | "strokeWidth"> | null {
  const isFrame = attribute("data-frame") !== null;
  if (!isFrame && attribute("data-line") === null) {
    return null;
  }
  const style = attribute("class") ?? "";
  const isDotted = style.includes("dotted");
  if (isFrame || !(isDotted || style.includes("dashed"))) {
    return {
      path: getShapePath(kind, attribute),
      fill: null,
      stroke,
      strokeWidth: TABLE_LINE_WIDTH,
    };
  }

  const [x1, y1, x2, y2] = [
    Number(attribute("x1") ?? 0),
    Number(attribute("y1") ?? 0),
    Number(attribute("x2") ?? 0),
    Number(attribute("y2") ?? 0),
  ];
  const length = Math.hypot(x2 - x1, y2 - y1);
  const getPoint = (distance: number) => [
    x1 + ((x2 - x1) * distance) / length,
    y1 + ((y2 - y1) * distance) / length,
  ];
  let path = "";
  for (let start = 0; start < length; start += isDotted ? DASH_LENGTH : DASH_LENGTH * 2) {
    const [x, y] = getPoint(start) as [number, number];
    path += isDotted
      ? getEllipsePath(x, y, TABLE_LINE_WIDTH / 2, TABLE_LINE_WIDTH / 2)
      : `M${x} ${y}L${getPoint(Math.min(start + DASH_LENGTH, length)).join(" ")}`;
  }
  return isDotted
    ? { path, fill: stroke, stroke: null, strokeWidth: 0 }
    : { path, fill: null, stroke, strokeWidth: TABLE_LINE_WIDTH };
}

function getEllipsePath(cx: number, cy: number, rx: number, ry: number): string {
  return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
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
      return getEllipsePath(cx, cy, rx, ry);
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
        result = multiplyTransforms(result, [1, 0, 0, 1, a, b ?? 0]);
        break;
      case "scale":
        result = multiplyTransforms(result, [a, 0, 0, b ?? a, 0, 0]);
        break;
      case "matrix":
        result = multiplyTransforms(result, [a, b ?? 0, c ?? 0, d ?? 0, e ?? 0, f ?? 0]);
        break;
      case "rotate": {
        const radians = (a * Math.PI) / 180;
        const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
        const [x, y] = [b ?? 0, c ?? 0];
        result = multiplyTransforms(result, [1, 0, 0, 1, x, y]);
        result = multiplyTransforms(result, [cos, sin, -sin, cos, 0, 0]);
        result = multiplyTransforms(result, [1, 0, 0, 1, -x, -y]);
        break;
      }
      case "skewX":
        result = multiplyTransforms(result, [1, 0, Math.tan((a * Math.PI) / 180), 1, 0, 0]);
        break;
      case "skewY":
        result = multiplyTransforms(result, [1, Math.tan((a * Math.PI) / 180), 0, 1, 0, 0]);
        break;
    }
  }
  return result;
}
