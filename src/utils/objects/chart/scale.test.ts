import { AxisOptions, getAxisRange } from "./scale";

const DAY = 86_400_000;

function getTimeLabels(low: number, high: number, shortestTime: number, steps: number): string[] {
  const options: AxisOptions = {
    type: "time",
    extent: { low, high, lowPositive: low, isWhole: true },
    min: null,
    max: null,
    step: null,
    format: null,
    hasZero: false,
    isRounded: false,
    steps,
    firstTime: low,
    isUtc: true,
    shortestTime,
    isPlain: true,
  };
  return getAxisRange(options).ticks.map(({ label }) => label);
}

describe("time axis", () => {
  test("labels days of data with dates, not times", () => {
    const start = Date.UTC(2026, 0, 1);
    expect(getTimeLabels(start, start + DAY, DAY, 5)).toEqual(["Jan 1", "Jan 2"]);
  });

  test("has at least three labels when its steps don't line up with its ends", () => {
    const labels = getTimeLabels(Date.UTC(2026, 0, 17), Date.UTC(2026, 6, 17), 30 * DAY, 4);
    expect(labels).toEqual(["Mar 2026", "May", "Jul"]);
  });
});
