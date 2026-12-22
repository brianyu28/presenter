import { histogram } from "./histogram";
import { mergeKeys } from "./math";
import { readChartData } from "./readChartData";
import { getRoundStep } from "./scale";
import { ChartData } from "./types";

const read = (data: ChartData, categories: string[] | null = null) =>
  readChartData({ data, series: null, categories, kind: "bar" });

describe("readChartData", () => {
  it("reads the same categories and values from every form of data", () => {
    const forms: ChartData[] = [
      { A: 1, B: null },
      [
        ["A", 1],
        ["B", null],
      ],
      [
        { x: "A", y: 1 },
        { x: "B", y: null },
      ],
    ];
    for (const { xType, categories, series } of [
      ...forms.map((d) => read(d)),
      read([1, null], ["A", "B"]),
    ]) {
      expect(xType).toBe("category");
      expect(categories.map(({ label }) => label)).toEqual(["A", "B"]);
      expect(series[0]!.points.map((point) => point?.y)).toEqual([1, null]);
    }
  });

  it("uses a number or time axis for points at numbers or dates", () => {
    expect(
      read([
        [3, 1],
        [1, 2],
      ]).xType,
    ).toBe("number");
    expect(read([[new Date("2026-01-01"), 1]]).xType).toBe("time");
  });

  it("lines up series that have different categories", () => {
    const { categories, series } = readChartData({
      data: null,
      series: [
        { name: "a", data: { A: 1, B: 2 } },
        { name: "b", data: { B: 3, C: 4 } },
      ],
      categories: null,
      kind: "bar",
    });
    expect(categories.map(({ label }) => label)).toEqual(["A", "B", "C"]);
    expect(series[1]!.points.map((point) => point?.y)).toEqual([undefined, 3, 4]);
  });
});

it("keeps removed categories where they were", () => {
  expect(mergeKeys(["a", "b", "c"], ["c", "a", "d"])).toEqual(["c", "a", "b", "d"]);
});

it("picks round steps", () => {
  expect(getRoundStep(97, 5)).toBe(20);
  expect(getRoundStep(0.6, 3)).toBeCloseTo(0.2);
  expect(getRoundStep(0, 5)).toBe(1);
});

it("counts every value once in a histogram, with the last bin including its end", () => {
  const points = histogram([0, 1, 5, 9, 10], { bins: [0, 5, 10] });
  expect(points.map(({ x, y }) => [x, y])).toEqual([
    [2.5, 2],
    [7.5, 3],
  ]);
  const values = Array.from({ length: 101 }, (_, i) => i / 10);
  expect(histogram(values).reduce((sum, { y }) => sum + y!, 0)).toBe(101);
});
