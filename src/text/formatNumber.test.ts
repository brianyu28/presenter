import { formatNumber } from "./formatNumber";

test("numbers are written with the decimal places they have, unless they don't end", () => {
  expect(formatNumber(3.14159, null)).toBe("3.14159");
  expect(formatNumber(0.1 + 0.2, null)).toBe("0.3");
  expect(formatNumber(1 / 3, null)).toBe("0.333");
  expect(formatNumber(1 / 3, { style: "percent" })).toBe("33.3%");
  expect(formatNumber(0.0001234, null)).toBe("0.000123");
  expect(formatNumber(12345678.99, null)).toBe("12,345,678.99");
});

test("a number that's counting only has more places than its ends if its format says", () => {
  expect(formatNumber(6.4182, { minimumFractionDigits: 1 }, 0)).toBe("6.4");
  expect(formatNumber(6.4182, { minimumFractionDigits: 1 })).toBe("6.418");
});

test("a format that isn't valid still shows the number", () => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  expect(formatNumber(3.5, { minimumFractionDigits: 2, maximumFractionDigits: 1 })).toBe("3.5");
});
