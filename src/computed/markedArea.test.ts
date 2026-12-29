import { Group } from "../objects/Group";
import { Outline } from "../objects/Outline";
import { Rectangle } from "../objects/Rectangle";
import { UnifiedCanvasContext } from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import { Animate } from "../types/Animate";
import { Easing } from "../types/Easing";
import { Size } from "../types/Size";
import { Slide } from "../types/Slide";
import { SlideAnimation } from "../types/SlideAnimation";
import { SlideObject } from "../types/SlideObject";
import { getObjectBounds } from "../utils/layout/getObjectBounds";
import { SlideReader } from "../utils/presentation/SlideReader";

const box = (x: number, y: number) => Rectangle({ x, y, width: 100, height: 100 });
const linear = { duration: 1000, easing: Easing.LINEAR };

/** Returns an outline's `[x, y, width, height]`, after some builds or partway through the last. */
function getBox(
  outline: Outline,
  objects: SlideObject[],
  animations: SlideAnimation[] = [],
  buildTime: number | null = null,
) {
  const args = {
    ctx: null as unknown as UnifiedCanvasContext,
    imageById: {},
    slideSize: Size({ width: 1920, height: 1080 }),
  };
  const slide = Slide({ objects, animations });
  const reader = new SlideReader({
    ...args,
    slide,
    buildIndex: animations.length,
    buildTime,
  });
  const { getCurrentObject, getTransform } = reader;
  const options = { ...args, getCurrentObject, getTransform };
  const { origin, size } = getObjectBounds(getCurrentObject(outline)!, options, outline)!;
  return [origin.x, origin.y, size.width, size.height].map(Math.round);
}

describe("outlines", () => {
  test("go around one object or several, with a gap on each side", () => {
    const [a, b] = [box(100, 100), box(500, 300)];
    const around = (props: Parameters<typeof Outline>[0]) => {
      const outline = Outline(props);
      return getBox(outline, [a, b, outline]);
    };
    expect(around({ around: a, gap: 10 })).toEqual([90, 90, 120, 120]);
    expect(around({ around: [a, b], gap: 10, gapX: 0 })).toEqual([100, 90, 500, 320]);
    expect(around({ x: 5, y: 6, width: 70, height: 80, gap: 10 })).toEqual([5, 6, 70, 80]);
  });

  test("move from one object to another, and to a set box", () => {
    const [a, b] = [box(0, 0), box(500, 0)];
    const outline = Outline({ around: a, gap: 0 });
    const objects = [a, b, outline];
    // They follow objects that move at the same time
    const together = [
      [Animate(outline, { around: b }, linear), Animate(b, { y: 400 }, linear)],
    ] as SlideAnimation[];
    expect(getBox(outline, objects, together, 500)).toEqual([250, 100, 100, 100]);
    expect(getBox(outline, objects, together)).toEqual([500, 400, 100, 100]);
    const away = [Animate(outline, { around: null, x: 200, width: 300, height: 100 }, linear)];
    expect(getBox(outline, objects, away, 500)).toEqual([100, 0, 200, 100]);
  });

  test("find objects in other groups, and go around the group that they're in", () => {
    const inner = box(10, 10);
    const outside = Outline({ around: inner, gap: 10 });
    const group = Group([inner], { x: 200, y: 200, width: 120, height: 120, scale: 2 });
    expect(getBox(outside, [group, outside])).toEqual([210, 210, 220, 220]);

    // The group is measured without the outline
    const content = box(0, 0);
    const inside = Outline({ gap: 10 });
    const parent = Group([content, inside]);
    Object.assign(inside, { around: parent });
    expect(getBox(inside, [parent])).toEqual([-10, -10, 120, 120]);
  });
});
