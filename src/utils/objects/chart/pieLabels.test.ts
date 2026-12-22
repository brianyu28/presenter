import { getAngleOutside, placeSliceLabels, type SliceLabel } from "./pieLabels";

function createLabels(shares: readonly number[]): SliceLabel[] {
  let end = 0;
  return shares.map((share) => {
    const start = end;
    end += share * Math.PI * 2;
    return { start, end, width: 200, height: 90, distance: 500, spare: 40, presence: 1 };
  });
}

describe("placeSliceLabels", () => {
  it("lines labels up with the middles of their slices if there's room", () => {
    const places = placeSliceLabels(createLabels([0.25, 0.25, 0.5]), 10);
    expect(places[0]!.x).toBeCloseTo(-places[0]!.y);
    expect(places[2]!).toMatchObject({ x: expect.closeTo(-600), y: expect.closeTo(0) });
  });

  it("moves labels of small slices apart, without moving them past others", () => {
    const labels = createLabels([0.5, 0.41, 0.02, 0.02, 0.02, 0.03]);
    const places = placeSliceLabels(labels, 10);
    places.forEach((a, i) => {
      places.slice(i + 1).forEach((b) => {
        expect(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) >= 90).toBe(true);
        expect(b.angle).toBeGreaterThan(a.angle);
      });
    });
    expect(getAngleOutside(labels[0]!, places[0]!)).toBe(0);
  });
});
