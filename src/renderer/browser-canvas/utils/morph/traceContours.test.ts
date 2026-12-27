import { getArea } from "../../../../morph/contours";
import { traceContours } from "./traceContours";

/** Makes a picture that's opaque wherever a function says. */
function createPicture(size: number, isOpaque: (x: number, y: number) => boolean): ImageData {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      data[(y * size + x) * 4 + 3] = isOpaque(x, y) ? 255 : 0;
    }
  }
  return { data, width: size, height: size } as ImageData;
}

const isBetween = (value: number, start: number, end: number) => value >= start && value < end;

describe("traceContours", () => {
  it("goes around a square with few points", () => {
    const picture = createPicture(40, (x, y) => isBetween(x, 10, 30) && isBetween(y, 10, 30));
    const [loop, ...others] = traceContours(picture);
    expect(others).toEqual([]);
    expect(loop!.length).toBeLessThanOrEqual(10);
    expect(Math.abs(getArea(loop!))).toBeCloseTo(400, -1);
    expect(Math.min(...loop!.map(({ x }) => x))).toBeCloseTo(10);
    expect(Math.max(...loop!.map(({ x }) => x))).toBeCloseTo(30);
  });

  it("goes around holes in the other direction", () => {
    const picture = createPicture(60, (x, y) => {
      const distance = Math.hypot(x - 30, y - 30);
      return distance < 25 && distance > 10;
    });
    const areas = traceContours(picture).map(getArea);
    expect(areas).toHaveLength(2);
    expect(Math.sign(areas[0]!)).toBe(-Math.sign(areas[1]!));
    expect(Math.abs(areas[0]! + areas[1]!)).toBeCloseTo(Math.PI * (25 ** 2 - 10 ** 2), -2);
  });

  it("finds nothing in an empty picture", () => {
    expect(traceContours(createPicture(10, () => false))).toEqual([]);
  });
});
