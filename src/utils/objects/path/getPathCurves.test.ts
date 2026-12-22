import { getPathCurves } from "./getPathCurves";

test("paths become absolute lines and curves", () => {
  expect(getPathCurves("m10 10h5v-5l-5,5z")).toEqual([
    { type: "move", to: { x: 10, y: 10 } },
    { type: "line", to: { x: 15, y: 10 } },
    { type: "line", to: { x: 15, y: 5 } },
    { type: "line", to: { x: 10, y: 10 } },
    { type: "close" },
  ]);
  expect(getPathCurves("M0 0 X 3")).toBeNull();
});

test("arcs go the way their flags say, even with the flags run together", () => {
  // Half a circle from (0, 0) to (10, 0), over the top when it's drawn clockwise
  for (const [path, top] of [
    ["M0 0A5 5 0 0 1 10 0", -5],
    ["M0 0a5 5 0 0010 0", 5],
  ] as const) {
    const curves = getPathCurves(path)!;
    expect(curves).toHaveLength(3);
    const middle = curves[1]!;
    expect(middle.type === "cubic" && middle.to.x).toBeCloseTo(5);
    expect(middle.type === "cubic" && middle.to.y).toBeCloseTo(top);
  }
});
