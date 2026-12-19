import { getElapsedText } from "./format";

describe("getElapsedText", () => {
  it("shows seconds alone under a minute", () => {
    expect(getElapsedText(4200)).toBe("4.2s");
    expect(getElapsedText(0)).toBe("0.0s");
  });

  it("shows minutes and seconds under an hour", () => {
    expect(getElapsedText(304_200)).toBe("5m 4.2s");
    expect(getElapsedText(60_000)).toBe("1m 0.0s");
  });

  it("shows hours, minutes, and seconds after an hour", () => {
    expect(getElapsedText(3_612_500)).toBe("1h 0m 12.5s");
    expect(getElapsedText(7_384_000)).toBe("2h 3m 4.0s");
  });

  it("rounds up to the next minute instead of showing 60 seconds", () => {
    expect(getElapsedText(59_960)).toBe("1m 0.0s");
  });
});
