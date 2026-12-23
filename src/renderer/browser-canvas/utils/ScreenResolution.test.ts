import { ScreenResolution } from "./ScreenResolution";

/** Returns how sharp an animation is after some frames that each take the same time. */
function getResolutionAfter(frameCount: number, frameTime: number): number {
  const resolution = new ScreenResolution();
  resolution.startAnimation();
  for (let i = 0; i < frameCount; i++) {
    resolution.addFrame(i * frameTime);
  }
  return resolution.moving;
}

describe("ScreenResolution", () => {
  test("only draws fewer pixels during animations that are too slow", () => {
    expect(getResolutionAfter(60, 1000 / 60)).toBe(1);
    expect(getResolutionAfter(6, 1000 / 30)).toBeCloseTo(0.71);
    expect(getResolutionAfter(60, 1000 / 30)).toBe(0.5);
  });

  test("is sharp again for the next animation", () => {
    const resolution = new ScreenResolution();
    resolution.startAnimation();
    for (let i = 0; i < 12; i++) {
      resolution.addFrame(i * 50);
    }
    resolution.startAnimation();
    expect(resolution.moving).toBe(1);
    expect(resolution.still).toBe(1);
  });
});
