import { Rectangle } from "../../objects/Rectangle";
import { Text } from "../../objects/Text";
import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { Update } from "../../types/Update";
import { getTextContent } from "../../utils/objects/text/getTextContent";
import { getObjectState } from "../../utils/presentation/getObjectState";
import { liveStore } from "./liveStore";
import { LiveValue } from "./LiveValue";
import { LIVE_CHANGE_DURATION } from "./resolveLiveValues";

let now = 0;

beforeEach(() => {
  now = 0;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  liveStore.reset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

function getState<T extends SlideObject>(slide: Slide, object: T, buildIndex: number = 0): T {
  return getObjectState({ slide, buildIndex, buildTime: null }).get(object) as T;
}

test("a build that changes a property to another live value shows that one", () => {
  const rectangle = Rectangle({ width: LiveValue(() => 1) });
  const slide = Slide({
    objects: [rectangle],
    animations: [Update(rectangle, { width: LiveValue(() => 2) })],
  });

  expect(getState(slide, rectangle, 0).width).toBe(1);
  expect(getState(slide, rectangle, 1).width).toBe(2);
});

test("a count shows whole numbers when it changes again partway", () => {
  let count = 1;
  const text = Text(LiveValue(() => count));
  const slide = Slide({ objects: [text] });
  const shown = new Set<unknown>();

  getState(slide, text);
  for (const next of [2, 4]) {
    count = next;
    liveStore.setViewers(next);
    for (let step = 0; step < 4; step++) {
      now += LIVE_CHANGE_DURATION / 7;
      shown.add(getTextContent(getState(slide, text)));
    }
  }
  now += LIVE_CHANGE_DURATION;
  shown.add(getTextContent(getState(slide, text)));

  expect(Array.from(shown)).toEqual(["1", "2", "3", "4"]);
});
