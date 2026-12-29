import { getEdges } from "../morph/contours";
import { OutlinedShape } from "../morph/pieces";
import { Circle } from "../objects/Circle";
import { Group } from "../objects/Group";
import { Image } from "../objects/Image";
import { Rectangle } from "../objects/Rectangle";
import { Text } from "../objects/Text";
import { UnifiedCanvasContext } from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import { DEFAULT_OBJECT_RENDERERS } from "../renderer/browser-canvas/utils/defaultObjectRenderers";
import { drawSlide } from "../renderer/browser-canvas/utils/drawSlide";
import { OutlineContext } from "../renderer/browser-canvas/utils/morph/OutlineContext";
import { createOutlinePath2D } from "../renderer/browser-canvas/utils/morph/OutlinePath";
import { MatchTransition } from "../transitions/MatchTransition";
import { Color } from "../types/Color";
import { Easing } from "../types/Easing";
import { Presentation } from "../types/Presentation";
import { Slide } from "../types/Slide";
import { getObjectState } from "../utils/presentation/getObjectState";
import { Morph } from "./Morph";

const LINEAR = { duration: 1000, easing: Easing.LINEAR };
const RED = Color(255, 0, 0);
const BLUE = Color(0, 0, 255);

const createSquare = (x: number, props: Partial<Rectangle> = {}) =>
  Rectangle({ x, y: 0, width: 100, height: 100, fillColor: BLUE, ...props });

/** Returns what's drawn on top of a slide's background, using a canvas that keeps outlines. */
function draw(slides: Slide[], buildTime: number | null, buildIndex = 1): OutlinedShape[] {
  const context = OutlineContext.create({
    type: "browser",
    context: { canvas: { width: 1000, height: 1000 } },
  } as unknown as UnifiedCanvasContext);
  // Pictures are left out, but can be drawn
  Object.assign(context, { drawImage: () => {} });
  drawSlide({
    ctx: { type: "browser", context, layerBudget: { remaining: 0 } } as never,
    presentation: Presentation({ slides, size: { width: 1000, height: 1000 } }),
    slideIndex: slides.length - 1,
    buildIndex,
    buildTime,
    createPath2D: createOutlinePath2D.browser,
    imageById: { "a.png": { image: { width: 50, height: 50 } } } as never,
    objectRenderers: DEFAULT_OBJECT_RENDERERS,
  });
  return context.shapes.slice(1);
}

function getShapeEdges({ contours }: OutlinedShape): number[] {
  const points = contours.flatMap(({ curves }) => curves.flatMap((curve) => [...curve]));
  return getEdges(points).map((edge) => Math.round(edge) + 0);
}

describe("Morph", () => {
  it("hides what it ends with until it starts, and then what it started with", () => {
    const [from, to] = [createSquare(0), createSquare(200, { opacity: 0.5 })];
    const slide = Slide({ objects: [from, to], animations: [Morph(from, to)] });
    const getOpacities = (buildIndex: number) => {
      const state = getObjectState({ slide, buildIndex, buildTime: null });
      return [from, to].map((object) => state.get(object)?.opacity);
    };
    expect(getOpacities(0)).toEqual([1, 0]);
    expect(getOpacities(1)).toEqual([0, 0.5]);
  });

  it("shows an object that was written as hidden", () => {
    const [from, to] = [createSquare(0), createSquare(200, { opacity: 0 })];
    expect(Morph(from, to)[0]!.props).toEqual({ opacity: 1 });
  });

  it("draws the outline and color partway between the two", () => {
    const [from, to] = [createSquare(0, { fillColor: RED }), createSquare(200)];
    const slide = Slide({ objects: [from, to], animations: [Morph(from, to, LINEAR)] });
    const [shape, ...others] = draw([slide], 500);
    expect(others).toEqual([]);
    expect(getShapeEdges(shape!)).toEqual([100, 0, 200, 100]);
    const { blue, red } = shape!.fill as Color;
    expect(red).toBeCloseTo(128, -1);
    expect(blue).toBeCloseTo(128, -1);
  });

  it("leaves the final object as it is once it's done", () => {
    const [from, to] = [Circle({ x: 0, y: 0, radius: 50 }), createSquare(200)];
    const slide = Slide({ objects: [from, to], animations: [Morph(from, to, LINEAR)] });
    const state = getObjectState({ slide, buildIndex: 1, buildTime: null });
    expect(Object.getOwnPropertySymbols(state.get(to))).toEqual([]);
    expect(draw([slide], null).map(getShapeEdges)).toEqual([[200, 0, 300, 100]]);
  });

  it("matches objects in lists in order", () => {
    const from = createSquare(0);
    const to = [createSquare(0), createSquare(200), createSquare(400)];
    const slide = Slide({ objects: [from, ...to], animations: [Morph(from, to, LINEAR)] });
    // Each starts as a third of the first square
    const widths = draw([slide], 1).map((shape) => {
      const [left, , right] = getShapeEdges(shape) as [number, number, number, number];
      return right - left;
    });
    expect(widths).toHaveLength(3);
    widths.forEach((width) => expect(Math.abs(width - 100 / 3)).toBeLessThan(2.5));
  });

  it("moves an object that it both starts and ends with", () => {
    const [first, both, last] = [createSquare(0), createSquare(200), createSquare(400)];
    const slide = Slide({
      objects: [first, both, last],
      animations: [Morph([first, both], [both, last], LINEAR)],
    });
    expect(draw([slide], null, 0).map(getShapeEdges)).toEqual([
      [0, 0, 100, 100],
      [200, 0, 300, 100],
    ]);
    expect(draw([slide], 500).map(getShapeEdges)).toEqual([
      [100, 0, 200, 100],
      [300, 0, 400, 100],
    ]);
  });

  it("goes from where an object is in a group", () => {
    const [from, to] = [createSquare(0), createSquare(400)];
    const group = Group([from], { x: 100, y: 100 });
    const slide = Slide({ objects: [group, to], animations: [Morph(from, to, LINEAR)] });
    expect(draw([slide], 500).map(getShapeEdges)).toEqual([[250, 50, 350, 150]]);
  });

  it("goes from where the last morph ended", () => {
    const [a, b, c] = [createSquare(0), createSquare(200), createSquare(400)];
    const slide = Slide({
      objects: [a, b, c],
      animations: [Morph(a, b, LINEAR), Morph(b, c, LINEAR)],
    });
    expect(draw([slide], 500, 2).map(getShapeEdges)).toEqual([[300, 0, 400, 100]]);
  });

  it("fades between objects without outlines, while they move", () => {
    const from = Image({ src: "a.png", x: 0, y: 0, width: 100, height: 100 });
    const to = createSquare(200);
    const slide = Slide({ objects: [from, to], animations: [Morph(from, to, LINEAR)] });
    const shape = draw([slide], 500).at(-1)!;
    expect(getShapeEdges(shape)).toEqual([100, 0, 200, 100]);
    expect((shape.fill as Color).alpha * shape.opacity).toBeCloseTo(0.5);
  });

  it("only blocks and has notes once", () => {
    const parts = Morph([createSquare(0), createSquare(100)], createSquare(200), {
      block: true,
      notes: "Now they merge",
    });
    expect(parts.map(({ block }) => block)).toEqual([false, false, true]);
    expect(parts.map(({ notes }) => notes)).toEqual(["Now they merge", null, null]);
  });

  it("says when an object is missing", () => {
    expect(() => Morph([], createSquare(0))).toThrow("at least one object");
    expect(() => Morph(undefined as never, createSquare(0))).toThrow();
  });
});

describe("MatchTransition", () => {
  const transition = MatchTransition(LINEAR);

  it("morphs different kinds of objects with the same key", () => {
    const circle = Circle({ key: "a", x: 50, y: 50, radius: 50, fillColor: RED });
    const slides = [
      Slide({ objects: [circle] }),
      Slide({ objects: [createSquare(200, { key: "a" })], transition }),
    ];
    const shapes = draw(slides, 500, 0);
    expect(shapes.map(getShapeEdges)).toEqual([[100, 0, 200, 100]]);
    expect(shapes[0]!.opacity * (shapes[0]!.fill as Color).alpha).toBe(1);
  });

  it("still fades ones that start out hidden, or have other keys", () => {
    const circle = Circle({ key: "a", x: 50, y: 50, radius: 50, fillColor: RED });
    const square = createSquare(200, { key: "b" });
    const slides = [Slide({ objects: [circle] }), Slide({ objects: [square], transition })];
    expect(draw(slides, 300, 0).map(getShapeEdges)).toEqual([[0, 0, 100, 100]]);

    const label = Text("", { key: "a", opacity: 0 });
    const hidden = [Slide({ objects: [circle] }), Slide({ objects: [label], transition })];
    expect(draw(hidden, 300, 0).map(getShapeEdges)).toEqual([[0, 0, 100, 100]]);
  });
});
