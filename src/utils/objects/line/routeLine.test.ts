import { Curve, getDistance, isStraight } from "../../../morph/contours";
import { LineRoute } from "../../../types/LineRoute";
import { blendCurves } from "./blendCurves";
import { routeLine } from "./routeLine";

const RIGHT = { x: 1, y: 0 };
const DOWN = { x: 0, y: 1 };
const LEFT = { x: -1, y: 0 };

type Point = readonly [x: number, y: number];

function route(
  type: LineRoute,
  [start, ...rest]: Point[],
  directions: [start: typeof RIGHT | null, end: typeof RIGHT | null] = [null, null],
  cornerRadius = 0,
) {
  const places = [start!, ...rest].map(([x, y]) => ({ x, y }));
  return routeLine({
    route: type,
    start: { position: places[0]!, direction: directions[0] },
    points: places.slice(1, -1),
    end: { position: places.at(-1)!, direction: directions[1] },
    cornerRadius,
    minimumReach: 50,
  });
}

/** Returns the ends of each of a line's curves, which have to join up. */
function getCorners(curves: readonly Curve[]): Point[] {
  curves.slice(1).forEach(([start], i) => {
    expect(getDistance(start, curves[i]![3])).toBeCloseTo(0);
  });
  return [curves[0]![0], ...curves.map((curve) => curve[3])].map(({ x, y }): Point => [
    Math.round(x) + 0,
    Math.round(y) + 0,
  ]);
}

describe("line routes", () => {
  const elbow = (...args: [Point[], Parameters<typeof route>[2]?]) =>
    getCorners(route(LineRoute.ELBOW, ...args));

  test("elbows turn as few times as they can", () => {
    const ends: Point[] = [
      [0, 0],
      [400, 200],
    ];
    expect(elbow(ends)).toEqual([
      [0, 0],
      [200, 0],
      [200, 200],
      [400, 200],
    ]);
    expect(elbow(ends, [RIGHT, DOWN])).toEqual([
      [0, 0],
      [400, 0],
      [400, 200],
    ]);
    expect(elbow(ends, [DOWN, null])).toEqual([
      [0, 0],
      [0, 200],
      [400, 200],
    ]);
    expect(
      elbow(
        [
          [0, 0],
          [400, 0],
        ],
        [RIGHT, RIGHT],
      ),
    ).toEqual([
      [0, 0],
      [400, 0],
    ]);
  });

  test("elbows go around when they have to turn back", () => {
    expect(
      elbow(
        [
          [0, 0],
          [100, 200],
        ],
        [RIGHT, LEFT],
      ),
    ).toEqual([
      [0, 0],
      [150, 0],
      [150, 200],
      [100, 200],
    ]);
    expect(
      elbow(
        [
          [0, 0],
          [-400, 200],
        ],
        [RIGHT, RIGHT],
      ),
    ).toEqual([
      [0, 0],
      [50, 0],
      [50, 100],
      [-450, 100],
      [-450, 200],
      [-400, 200],
    ]);
    expect(
      elbow(
        [
          [0, 0],
          [-400, 200],
        ],
        [RIGHT, DOWN],
      ),
    ).toEqual([
      [0, 0],
      [50, 0],
      [50, 150],
      [-400, 150],
      [-400, 200],
    ]);
  });

  test("lines go through their points, and only elbows avoid slanting", () => {
    const places: Point[] = [
      [0, 0],
      [100, 300],
      [250, 100],
      [400, 300],
    ];
    for (const type of [LineRoute.STRAIGHT, LineRoute.CURVED]) {
      expect(getCorners(route(type, places))).toEqual(expect.arrayContaining(places));
    }
    const corners = elbow(places);
    // It only turns at the last of them
    expect(corners).toContainEqual(places[2]);
    corners.slice(1).forEach(([x, y], i) => {
      expect(x === corners[i]![0] || y === corners[i]![1]).toBe(true);
    });
  });

  test("corners are rounded as much as there's room for", () => {
    const places: Point[] = [
      [0, 0],
      [100, 0],
      [100, 60],
    ];
    const curves = route(LineRoute.STRAIGHT, places, undefined, 40);
    expect(getCorners(curves)).toEqual([
      [0, 0],
      [70, 0],
      [100, 30],
      [100, 60],
    ]);
    expect(curves.map(isStraight)).toEqual([true, false, true]);
  });

  test("blend into each other, even with a different number of turns", () => {
    const ends: Point[] = [
      [0, 0],
      [400, 200],
    ];
    const [straight, turning] = [route(LineRoute.STRAIGHT, ends), route(LineRoute.ELBOW, ends)];
    const at = (weight: number) =>
      getCorners(
        blendCurves([
          { value: straight, weight: 1 - weight },
          { value: turning, weight },
        ]),
      );
    expect(at(1)).toEqual(getCorners(turning));
    expect(at(0)).toEqual([
      [0, 0],
      [133, 67],
      [267, 133],
      [400, 200],
    ]);
  });
});
