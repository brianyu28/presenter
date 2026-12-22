import { getStrokeDashes } from "./getStrokeDashes";

const PLAIN = {
  capLength: 0,
  dashGap: 10,
  dashLength: 20,
  drawn: 1,
  isDrawnFromCenter: false,
  isEndDashed: false,
  pathLength: 100,
};

/** Returns where each dash is along a path that's 100 pixels long. */
function getDashes(props: Partial<Parameters<typeof getStrokeDashes>[0]>) {
  const dashes = getStrokeDashes({ ...PLAIN, ...props });
  if (dashes === null) {
    return [];
  }
  let position = -dashes.offset;
  const spans: number[][] = [];
  for (let i = 0; position < 100 && i < dashes.pattern.length; i += 2) {
    spans.push([position, position + dashes.pattern[i]!]);
    position += dashes.pattern[i]! + dashes.pattern[i + 1]!;
  }
  return spans;
}

describe("getStrokeDashes", () => {
  test("keeps dashes in place while more of a path is drawn", () => {
    const drawn = (amount: number) => getDashes({ drawn: amount });
    expect(drawn(0.4)).toEqual([
      [0, 20],
      [30, 40],
    ]);
    expect(drawn(0.55)).toEqual([
      [0, 20],
      [30, 50],
    ]);
    expect(getDashes({ drawn: 0.4, isDrawnFromCenter: true })).toEqual([
      [30, 50],
      [60, 70],
    ]);
  });

  test("includes rounded ends in the length of a dash", () => {
    expect(getStrokeDashes({ ...PLAIN, capLength: 8 })!.pattern).toEqual([12, 18]);
    expect(getStrokeDashes({ ...PLAIN, capLength: 20 })!.pattern).toEqual([0, 30]);
  });

  test("ends in a dash when something joins onto the end", () => {
    for (const drawn of [0.31, 0.5, 0.55, 0.58, 0.77, 1]) {
      expect(getDashes({ drawn, isEndDashed: true }).at(-1)![1]).toBeCloseTo(drawn * 100);
    }
  });

  test("draws a solid stroke without dashes or gaps", () => {
    expect(getStrokeDashes({ ...PLAIN, dashLength: 0, dashGap: null })!.pattern).toEqual([]);
    expect(getStrokeDashes({ ...PLAIN, dashGap: 0 })!.pattern).toEqual([]);
    expect(getStrokeDashes({ ...PLAIN, dashLength: 0, drawn: 0.5 })!.pattern).toEqual([50, 100]);
  });
});
