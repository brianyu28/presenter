import { Path } from "../objects/Path";
import { Polygon } from "../objects/Polygon";
import { Color } from "../types/Color";
import { Interpolator } from "../types/Interpolator";
import { getSmoothPathInterpolator } from "../utils/interpolate/getSmoothPathInterpolator";
import { animatePath, animatePolygon } from "./pathMorph";

const SQUARE = "M 0 0 H 100 V 100 H 0 Z";
const CIRCLE = "M 0 50 A 50 50 0 1 1 100 50 A 50 50 0 1 1 0 50 Z";

const getSubpathCount = (path: string) => path.match(/M/g)?.length ?? 0;

describe("animatePath", () => {
  it("morphs between paths with different steps", () => {
    const path = Path({ path: SQUARE });
    const { path: halfway } = animatePath(path, { path: CIRCLE }, 0.5, null);
    expect(halfway).not.toBe(SQUARE);
    expect(halfway).not.toBe(CIRCLE);
    expect(getSubpathCount(halfway)).toBe(1);
  });

  it("uses the paths themselves at the start and end", () => {
    const path = Path({ path: SQUARE });
    expect(animatePath(path, { path: CIRCLE }, 0, null).path).toBe(SQUARE);
    expect(animatePath(path, { path: CIRCLE }, 1, null).path).toBe(CIRCLE);
  });

  it("moves each point to the same one in paths with the same steps", () => {
    const path = Path({ path: "M 0 0 L 100 0 L 50 100 Z" });
    const props = { path: "M 20 10 L 120 10 L 70 110 Z" };
    expect(animatePath(path, props, 0.5, null).path).toBe("M 10 5 L 110 5 L 60 105 Z");
  });

  it("keeps the hole in a filled path open until the end", () => {
    const hole = "M 25 50 A 25 25 0 1 0 75 50 A 25 25 0 1 0 25 50 Z";
    const path = Path({ path: `${CIRCLE} ${hole}`, fillColor: Color.BLACK });
    expect(getSubpathCount(animatePath(path, { path: SQUARE }, 0.5, null).path)).toBe(2);
  });

  it("changes at once to or from a path that isn't valid", () => {
    expect(animatePath({ ...Path(), path: "?" }, { path: SQUARE }, 0.5, null).path).toBe(SQUARE);
    expect(animatePath(Path({ path: SQUARE }), { path: "?" }, 0.5, null).path).toBe("?");
  });

  it("lets an animation's own interpolators go first", () => {
    const custom: Interpolator<string> = {
      check: (value): value is string => typeof value === "string",
      interpolate: () => "custom",
    };
    const path = Path({ path: SQUARE });
    expect(animatePath(path, { path: CIRCLE }, 0.5, [custom]).path).toBe("custom");
  });
});

describe("animatePolygon", () => {
  const triangle = Polygon({
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 50, y: 100 },
    ],
  });

  it("moves each corner when there are as many", () => {
    const points = triangle.points.map(({ x, y }) => ({ x: x + 20, y }));
    expect(animatePolygon(triangle, { points }, 0.5, null).points).toEqual([
      { x: 10, y: 0 },
      { x: 110, y: 0 },
      { x: 60, y: 100 },
    ]);
  });

  it("adds corners partway along sides", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const halfway = animatePolygon(triangle, { points }, 0.5, null).points;
    expect(halfway.length).toBeGreaterThanOrEqual(4);
    expect(Math.max(...halfway.map(({ y }) => y))).toBeCloseTo(100);
    expect(animatePolygon(triangle, { points }, 1, null).points).toBe(points);
  });
});

describe("getSmoothPathInterpolator", () => {
  it("morphs paths for any property", () => {
    const { check, interpolate } = getSmoothPathInterpolator(SQUARE, CIRCLE, 3);
    expect(check(SQUARE, "outline")).toBe(true);
    expect(getSubpathCount(interpolate(SQUARE, CIRCLE, 0.5))).toBe(1);
  });
});
