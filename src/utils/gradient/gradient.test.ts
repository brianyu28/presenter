import { BoundingBox } from "../../types/BoundingBox";
import { Color } from "../../types/Color";
import { LinearGradient } from "../../types/LinearGradient";
import { interpolateFill } from "../interpolate/interpolateFill";
import { getColorStops, withEvenFades } from "./colorStops";
import { blendPaints, PlacedGradient, placeGradient, transformGradient } from "./paint";

const { BLUE, RED, TRANSPARENT, WHITE } = Color;

describe("placeGradient", () => {
  const box = BoundingBox({ origin: { x: 100, y: 0 }, size: { width: 200, height: 100 } });

  it("reaches the edges of its box, or the corners at an angle", () => {
    const { start, end } = placeGradient(LinearGradient({ colors: [RED, BLUE] }), box);
    expect([start, end]).toEqual([
      { x: 100, y: 50 },
      { x: 300, y: 50 },
    ]);

    const diagonal = placeGradient(LinearGradient({ angle: 45, colors: [RED, BLUE] }), box);
    // The corner is as far along the gradient as its start is
    expect(diagonal.start.x + diagonal.start.y).toBeCloseTo(100);
    expect(diagonal.end.x + diagonal.end.y).toBeCloseTo(400);
  });

  it("has the same colors in the same places once it's stretched", () => {
    const gradient = placeGradient(LinearGradient({ angle: 30, colors: [RED, BLUE] }), box);
    const stretched = transformGradient([3, 0, 0, 0.5, 40, 7], gradient);
    const getProgress = ({ start, end }: typeof gradient, x: number, y: number) => {
      const [dx, dy] = [end.x - start.x, end.y - start.y];
      return ((x - start.x) * dx + (y - start.y) * dy) / (dx ** 2 + dy ** 2);
    };
    for (const [x, y] of [
      [100, 0],
      [250, 80],
    ] as const) {
      expect(getProgress(stretched, 3 * x + 40, 0.5 * y + 7)).toBeCloseTo(
        getProgress(gradient, x, y),
      );
    }
  });
});

describe("interpolateFill", () => {
  it("turns a color into a gradient, and one gradient into another", () => {
    const gradient = LinearGradient({ angle: 90, colors: [RED, BLUE] });
    expect(interpolateFill.interpolate(WHITE, gradient, 0.5)).toEqual({
      angle: 90,
      colors: [Color(255, 128, 128), Color(128, 128, 255)],
      stops: [0, 1],
    });

    const other = LinearGradient({ colors: [RED, RED, BLUE], stops: [0, 0.8, 1] });
    const halfway = interpolateFill.interpolate(gradient, other, 0.5) as LinearGradient;
    expect(halfway.angle).toBe(45);
    expect(halfway.stops).toEqual([0, 0, 0.8, 0.8, 1, 1]);
    expect(halfway.colors[2]).toEqual(Color(153, 0, 102));
  });
});

it("keeps hard edges with a different number of colors", () => {
  const hard = LinearGradient({ colors: [RED, RED, BLUE, BLUE], stops: [0, 0.5, 0.5, 1] });
  const soft = LinearGradient({ colors: [RED, BLUE] });
  const { colors, stops } = interpolateFill.interpolate(hard, soft, 0) as LinearGradient;
  expect(stops).toEqual([0, 0, 0.5, 0.5, 1, 1]);
  expect(colors).toEqual([RED, RED, RED, BLUE, BLUE, BLUE]);
});

it("fades to clear without getting darker, even partway through an animation", () => {
  for (const alpha of [0, 0.001]) {
    const colors = [RED, { ...TRANSPARENT, alpha }];
    const stops = withEvenFades(getColorStops(LinearGradient({ colors })));
    const reds = stops.filter(({ color }) => color.alpha > 0.05).map(({ color }) => color.red);
    expect(Math.min(...reds)).toBeGreaterThan(245);
  }
});

it("turns a gradient around without flattening it", () => {
  const box = BoundingBox({ size: { width: 100, height: 100 } });
  const [from, to] = [0, 180].map((angle) =>
    placeGradient(LinearGradient({ angle, colors: [RED, BLUE] }), box),
  ) as [PlacedGradient, PlacedGradient];
  const { start, end } = blendPaints(from, to, 0.5) as PlacedGradient;
  expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeCloseTo(100);
});
