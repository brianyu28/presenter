import { FadeIn } from "../../animations/FadeIn";
import { defineObject } from "../../computed/defineObject";
import { Circle } from "../../objects/Circle";
import { Group } from "../../objects/Group";
import { Line } from "../../objects/Line";
import { Rectangle } from "../../objects/Rectangle";
import { UnifiedCanvasContext } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { MatchTransition } from "../../transitions/MatchTransition";
import { Anchor } from "../../types/Anchor";
import { Animate } from "../../types/Animate";
import { Color } from "../../types/Color";
import { Easing } from "../../types/Easing";
import { Size } from "../../types/Size";
import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { getObjectState } from "../presentation/getObjectState";
import { createMatchSlide } from "./createMatchSlide";

const DURATION = 1000;

/** Returns a slide's objects at a time in the transition between two slides, in drawing order. */
function drawTransition(from: Slide, to: Slide) {
  const slide = createMatchSlide(
    from,
    to,
    MatchTransition({ duration: DURATION, easing: Easing.LINEAR }),
    {
      backgroundColor: Color.WHITE,
      ctx: null as unknown as UnifiedCanvasContext,
      imageById: {},
      slideSize: Size({ width: 1000, height: 500 }),
    },
  );
  return (time: number) => {
    const state = getObjectState({ slide, buildIndex: 1, buildTime: time });
    const read = (objects: readonly SlideObject[]): Record<string, unknown>[] =>
      objects.map((object) => {
        const current = state.get(object) as SlideObject & { objects?: SlideObject[] };
        return { ...current, ...(current.objects && { objects: read(current.objects) }) };
      });
    return read(slide.objects);
  };
}

describe("createMatchSlide", () => {
  test("moves matched objects from where they ended up, and fades the rest", () => {
    const card = Rectangle({ key: "card", x: 0 });
    const leaving = Rectangle({ x: 1 });
    const entering = Rectangle({ x: 2, opacity: 0.5 });
    const draw = drawTransition(
      Slide({ objects: [card, leaving], animations: [Animate(card, { x: 100 })] }),
      Slide({ objects: [entering, Rectangle({ key: "card", x: 300 })] }),
    );
    // What's leaving stays above the card, as it was
    expect(draw(0)).toMatchObject([
      { x: 2, opacity: 0 },
      { x: 100, opacity: 1 },
      { x: 1, opacity: 1 },
    ]);
    expect(draw(500)).toMatchObject([{ x: 2 }, { x: 200, opacity: 1 }, { x: 1 }]);
    expect(draw(DURATION)).toMatchObject([
      { x: 2, opacity: 0.5 },
      { x: 300, opacity: 1 },
      { x: 1, opacity: 0 },
    ]);
  });

  test("matches objects without keys only if they're the same or look the same", () => {
    const shared = Rectangle({ x: 5 });
    const draw = drawTransition(
      Slide({
        objects: [Circle({ radius: 9 }), shared, Rectangle({ x: 50 })],
        animations: [Animate(shared, { x: 80 })],
      }),
      Slide({ objects: [Circle({ radius: 9 }), shared, Rectangle({ x: 60 })] }),
    );
    expect(draw(0)).toMatchObject([
      { radius: 9, opacity: 1 },
      { x: 80, opacity: 1 },
      { x: 50, opacity: 1 },
      { x: 60, opacity: 0 },
    ]);
  });

  test("matches objects inside groups", () => {
    const card = (x: number, width: number, extra: SlideObject[]) =>
      Group([Rectangle({ key: "box", width }), ...extra], { key: "card", x });
    const draw = drawTransition(
      Slide({ objects: [card(0, 100, [])] }),
      Slide({ objects: [card(200, 300, [Circle()])] }),
    );
    expect(draw(500)).toMatchObject([{ x: 100, objects: [{ width: 200 }, { opacity: 1 / 6 }] }]);
  });

  test("keeps a group that fits its contents from fitting both slides' contents", () => {
    const box = (key: string, x: number) => Rectangle({ key, x, width: 100, height: 100 });
    const fitted = (objects: SlideObject[]) =>
      Group(objects, { key: "group", anchor: Anchor.CENTER, x: 500, width: null, height: null });
    const draw = drawTransition(
      Slide({ objects: [fitted([box("a", 0)])] }),
      Slide({ objects: [fitted([box("a", 100), box("b", 300)])] }),
    );
    expect(draw(0)).toMatchObject([{ x: 500, boxX: 0, width: 100 }]);
    expect(draw(DURATION)).toMatchObject([{ x: 500, boxX: 100, width: 300 }]);
  });

  test("keeps an object in place when its anchor changes", () => {
    const box = { key: "box", width: 100, height: 100 };
    const draw = drawTransition(
      Slide({ objects: [Rectangle({ ...box, anchor: Anchor.CENTER, x: 50, y: 50 })] }),
      Slide({ objects: [Rectangle({ ...box, anchor: Anchor.TOP_LEFT, x: 10, y: 0 })] }),
    );
    expect(draw(0)).toMatchObject([{ x: 0, y: 0, opacity: 1 }]);
    expect(draw(500)).toMatchObject([{ x: 5, y: 0, opacity: 1 }]);
  });

  test("keeps objects hidden that the new slide starts without", () => {
    const card = Rectangle({ key: "card" });
    const entering = Rectangle({ x: 1 });
    const draw = drawTransition(
      Slide({ objects: [Rectangle({ key: "card" })] }),
      Slide({ objects: [card, entering], animations: [FadeIn([card, entering])] }),
    );
    expect(draw(500)).toMatchObject([{ opacity: 0.5 }, { opacity: 0 }]);
    expect(draw(DURATION)).toMatchObject([{ opacity: 0 }, { opacity: 0 }]);
  });

  test("objects that refer to others follow the ones on the new slide", () => {
    const Link = defineObject<{ to: SlideObject | null }>({
      type: "TestLink",
      defaults: { to: null },
      draw: () => [],
    });
    const from = Rectangle({ key: "end", x: 0 });
    const to = Rectangle({ key: "end", x: 100 });
    const draw = drawTransition(
      Slide({ objects: [from, Link({ to: from }), Link({ to: from, opacity: 0.5 })] }),
      Slide({ objects: [to, Link({ to })] }),
    );
    // One link matches, and the other is leaving
    expect(draw(0)).toMatchObject([{ x: 0 }, { opacity: 1 }, { opacity: 0.5 }]);
    expect(draw(0).map((object) => object.to)).toEqual([undefined, to, to]);
  });

  test("a line that was detached on the old slide stays where it was", () => {
    const box = Rectangle({ width: 100, height: 100 });
    const line = Line({ from: box, endX: 500, endY: 50, gap: 0 });
    const draw = drawTransition(
      Slide({ objects: [box, line], animations: [Animate(line, { from: null })] }),
      Slide({ objects: [] }),
    );
    expect(draw(0)[1]).toMatchObject({ startX: 100, startY: 50, endX: 500, endY: 50 });
  });

  test("fades a new background in over the old one", () => {
    const background = (color: string) =>
      Rectangle({ width: 1000, height: 500, fillColor: Color(color) });
    const draw = drawTransition(
      Slide({ objects: [background("#000")] }),
      Slide({ objects: [background("#00f")] }),
    );
    expect(draw(500)).toMatchObject([{ opacity: 1 }, { opacity: 0.5 }]);
  });
});
