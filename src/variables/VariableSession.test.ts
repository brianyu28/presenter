import type { BuildPosition } from "../live/protocol/channels";
import { Text } from "../objects/Text";
import { Animate } from "../types/Animate";
import { Presentation } from "../types/Presentation";
import { Slide } from "../types/Slide";
import { atMoment } from "./getVariableMoment";
import { Variable } from "./Variable";
import { VariableSession } from "./VariableSession";
import { variableStore } from "./variableStore";

let now = 0;
let position: BuildPosition;
const rate = Variable(6, { min: 0, max: 12, step: 0.5 });
const presentation = Presentation({
  title: "Test",
  slides: [
    Slide({ objects: [Text(rate)], animations: [Animate(rate, { value: 9 })] }),
    Slide({
      objects: [Text(rate)],
      animations: [Animate(rate, { value: rate.map((x) => x + 1) })],
    }),
  ],
});
let session: VariableSession;

beforeEach(() => {
  now = 0;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  position = { slide: 0, build: 0 };
  variableStore.sessions.clear();
  session = new VariableSession(presentation, () => position);
  variableStore.sessions.add(session);
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** Returns what's shown at a build, as a renderer reads it. */
function valueAt(slideIndex: number, buildIndex: number, buildTime: number | null = null): number {
  const moment = { slideIndex, buildIndex, buildTime };
  return atMoment(presentation, moment, () => rate.get(), session);
}

test("builds change a variable, on every slide after them", () => {
  expect([valueAt(0, 0), valueAt(0, 1), valueAt(1, 0), valueAt(1, 1)]).toEqual([6, 9, 9, 10]);
  expect(valueAt(0, 1, 0)).toBe(6);
  expect(valueAt(0, 1, 1e6)).toBe(9);
});

test("a value set by hand lasts until a build changes the variable", () => {
  rate.set(3.2, 0);
  expect(valueAt(0, 0)).toBe(3);
  expect(valueAt(0, 1)).toBe(9);

  position = { slide: 1, build: 0 };
  rate.set((value) => value - 5, 0);
  expect([valueAt(0, 0), valueAt(0, 1), valueAt(1, 0), valueAt(1, 1)]).toEqual([3, 4, 4, 5]);

  // Playing the first build again starts over from it, but keeps what was set before it
  session.forgetAfter({ slide: 0, build: 1 });
  expect([valueAt(0, 0), valueAt(0, 1), valueAt(1, 1)]).toEqual([3, 9, 10]);
});

test("a change by hand is gradual, and can be put back partway", () => {
  rate.set(12);
  expect(rate.get()).toBe(12);
  expect(valueAt(0, 0)).toBe(6);
  now = 200;
  const partway = valueAt(0, 0);
  expect(partway).toBeGreaterThan(6);
  expect(partway).toBeLessThan(12);

  session.reset();
  expect(valueAt(0, 0)).toBeCloseTo(partway);
  now = 1000;
  expect(valueAt(0, 0)).toBe(6);
});

test("another window shows the same values", () => {
  rate.set(2, 0);
  const other = new VariableSession(presentation, () => position);
  other.receive(JSON.parse(JSON.stringify(session.share())));
  expect(other.getValue(rate)).toBe(2);
});
