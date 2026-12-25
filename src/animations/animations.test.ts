import { Line } from "../objects/Line";
import { Rectangle } from "../objects/Rectangle";
import { Animate } from "../types/Animate";
import { Pause } from "../types/Pause";
import { Slide } from "../types/Slide";
import { SlideAnimation } from "../types/SlideAnimation";
import { SlideObject } from "../types/SlideObject";
import { Update } from "../types/Update";
import { getAnimationSchedule } from "../utils/animate/getAnimationSchedule";
import { getObjectState } from "../utils/presentation/getObjectState";
import { Draw } from "./Draw";
import { FadeIn } from "./FadeIn";
import { FadeOut } from "./FadeOut";
import { Hide } from "./Hide";
import { Sequence } from "./Sequence";
import { Show } from "./Show";

function getSpans(build: SlideAnimation): number[][] {
  return getAnimationSchedule(build).map(({ changeTime, endTime }) => [changeTime, endTime]);
}

function getStart(object: SlideObject, animations: SlideAnimation[]) {
  const slide = Slide({ objects: [object], animations });
  return getObjectState({ slide, buildIndex: 0, buildTime: null }).get(object);
}

test("a list staggers its animations, and what follows a blocking one waits for all of them", () => {
  const boxes = [Rectangle(), Rectangle(), Rectangle()];
  const params = { delay: 50, stagger: 100, block: true, notes: "Boxes" };
  const animations = FadeIn(boxes, params);
  expect(animations.map(({ notes }) => notes)).toEqual(["Boxes", null, null]);
  expect(getSpans([animations, Animate(boxes, { x: 1 }, 200)])).toEqual([
    ...[50, 150, 250].map((start) => [start, start + 500]),
    ...[750, 750, 750].map((start) => [start, start + 200]),
  ]);

  const reversed = FadeIn(boxes, { stagger: -100, block: true });
  expect(reversed.map(({ object }) => object)).toEqual([...boxes].reverse());
  expect(getSpans([reversed, FadeIn(Line(), 10)]).map(([start]) => start)).toEqual([
    0, 100, 200, 700,
  ]);
});

test("a sequence plays each step after the last, alongside the rest of the build", () => {
  const box = Rectangle();
  const line = Line();
  const sequence = Sequence([
    Animate(box, { x: 1 }, { duration: 300, block: true }),
    [Draw(line, { delay: 100, duration: 200 }), FadeOut(box, 700)],
    Pause(-200),
    Sequence([Update(box, { y: 1 }, { delay: 50 }), FadeIn(box, 100)]),
    [],
    FadeIn(box, 100),
  ]);
  expect(getSpans([sequence, FadeIn(box, 10)])).toEqual([
    [0, 300],
    [0, 10],
    [300, 1000],
    [400, 600],
    [850, 850],
    [850, 950],
    [950, 1050],
  ]);
});

test("objects start hidden if the first change to what hides them is an animation that shows them", () => {
  const line = Line();
  expect(getStart(line, [Animate(line, { endX: 5 }), [FadeIn(line), Draw(line)]])).toMatchObject({
    opacity: 0,
    drawn: 0,
  });
  expect(getStart(line, [Show(line)])).toMatchObject({ opacity: 0 });
  expect(getStart(line, [Hide(line), Show(line)])).toBe(line);
  // Written first, but it happens after the line fades out
  expect(getStart(line, [[FadeIn(line, { delay: 600 }), FadeOut(line)]])).toBe(line);
  expect(getStart(line, [Animate(line, { opacity: 1, drawn: 1 })])).toBe(line);
  const dimmed = Line({ opacity: 0.3 });
  expect(getStart(dimmed, [FadeIn(dimmed)])).toBe(dimmed);
});
