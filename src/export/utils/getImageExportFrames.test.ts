import { Show } from "../../animations/Show";
import { Rectangle } from "../../objects/Rectangle";
import { Animate } from "../../types/Animate";
import { Pause } from "../../types/Pause";
import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { getImageExportFrames } from "./getImageExportFrames";

describe("getImageExportFrames", () => {
  it("returns key builds for non-animated exports", () => {
    const presentation = Presentation({
      slides: [
        Slide({
          isStartKey: true,
          animations: [Pause(100, { isKey: true }), Pause(100)],
        }),
        Slide(),
      ],
    });

    expect([
      ...getImageExportFrames({
        presentation,
        isAnimatedExport: false,
        animationHoldFrames: 1,
        framesPerSecond: 30,
      }),
    ]).toEqual([
      { imageIndex: 0, slideIndex: 0, buildIndex: 0, buildTime: null, repeatOf: null },
      { imageIndex: 1, slideIndex: 0, buildIndex: 1, buildTime: null, repeatOf: null },
      { imageIndex: 2, slideIndex: 0, buildIndex: 2, buildTime: null, repeatOf: null },
      { imageIndex: 3, slideIndex: 1, buildIndex: 0, buildTime: null, repeatOf: null },
    ]);
  });

  it("returns holds and animation frames for animated exports", () => {
    const rectangle = Rectangle();
    const presentation = Presentation({
      slides: [
        Slide({
          objects: [rectangle],
          animations: [Animate(rectangle, { x: 100 }, 1000)],
        }),
      ],
    });

    expect([
      ...getImageExportFrames({
        presentation,
        isAnimatedExport: true,
        animationHoldFrames: 2,
        framesPerSecond: 2,
      }),
    ]).toEqual([
      { imageIndex: 0, slideIndex: 0, buildIndex: 0, buildTime: null, repeatOf: null },
      { imageIndex: 1, slideIndex: 0, buildIndex: 0, buildTime: null, repeatOf: 0 },
      { imageIndex: 2, slideIndex: 0, buildIndex: 1, buildTime: 0, repeatOf: null },
      { imageIndex: 3, slideIndex: 0, buildIndex: 1, buildTime: 500, repeatOf: null },
      { imageIndex: 4, slideIndex: 0, buildIndex: 1, buildTime: null, repeatOf: null },
      { imageIndex: 5, slideIndex: 0, buildIndex: 1, buildTime: null, repeatOf: 4 },
    ]);
  });

  describe("for slides with durations", () => {
    const rectangle = Rectangle({ opacity: 0 });
    const presentation = Presentation({
      slides: [
        Slide({
          objects: [rectangle],
          animations: [
            [
              Show(rectangle, { delay: 750 }),
              Animate(rectangle, { x: 100 }, { delay: 250, duration: 250 }),
            ],
          ],
          duration: 1000,
        }),
        Slide({ duration: 500 }),
      ],
    });
    const props = {
      presentation,
      isAnimatedExport: true,
      animationHoldFrames: 1,
      framesPerSecond: 4,
    };

    it("shows each moment at its time, and starts slides at their times", () => {
      expect([...getImageExportFrames(props)]).toEqual([
        { imageIndex: 0, slideIndex: 0, buildIndex: 1, buildTime: 0, repeatOf: null },
        { imageIndex: 1, slideIndex: 0, buildIndex: 1, buildTime: 250, repeatOf: 0 },
        { imageIndex: 2, slideIndex: 0, buildIndex: 1, buildTime: 500, repeatOf: null },
        { imageIndex: 3, slideIndex: 0, buildIndex: 1, buildTime: null, repeatOf: null },
        { imageIndex: 4, slideIndex: 1, buildIndex: 0, buildTime: null, repeatOf: null },
        { imageIndex: 5, slideIndex: 1, buildIndex: 0, buildTime: null, repeatOf: 4 },
      ]);
    });

    it("keeps frame numbers when only some slides are exported", () => {
      const selection = { slideIndices: [1], startTime: null, endTime: null };
      expect(
        [...getImageExportFrames({ ...props, selection })].map((frame) => frame.imageIndex),
      ).toEqual([4, 5]);
    });
  });
});
