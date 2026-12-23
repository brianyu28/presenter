import { Arrow } from "../../../objects/Arrow";
import { Group } from "../../../objects/Group";
import { Line } from "../../../objects/Line";
import { Rectangle } from "../../../objects/Rectangle";
import { Row } from "../../../objects/Row";
import { UnifiedCanvasContext } from "../../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { Anchor } from "../../../types/Anchor";
import { Animate } from "../../../types/Animate";
import { Easing } from "../../../types/Easing";
import { Size } from "../../../types/Size";
import { Slide } from "../../../types/Slide";
import { SlideAnimation } from "../../../types/SlideAnimation";
import { SlideObject } from "../../../types/SlideObject";
import { Update } from "../../../types/Update";
import { SlideReader } from "../../presentation/SlideReader";

const box = (x: number, y: number) => Rectangle({ x, y, width: 100, height: 100 });
const linear = { duration: 1000, easing: Easing.LINEAR };

/** Returns where a line is, as `[startX, startY, endX, endY]`, after some builds or partway through. */
function getEnds(
  line: Line | Arrow,
  objects: SlideObject[],
  animations: SlideAnimation[] = [],
  buildTime: number | null = null,
) {
  const reader = new SlideReader({
    slide: Slide({ objects, animations }),
    buildIndex: animations.length,
    buildTime,
    ctx: null as unknown as UnifiedCanvasContext,
    imageById: {},
    slideSize: Size({ width: 1920, height: 1080 }),
  });
  const { startX, startY, endX, endY } = reader.getCurrentObject(line)!;
  return [startX, startY, endX, endY].map((value) => Math.round(value));
}

describe("connected lines", () => {
  test("go between the sides that face each other, and follow both objects", () => {
    const [from, to] = [box(0, 0), box(500, 0)];
    const arrow = Arrow({ from, to, gap: 10 });
    expect(getEnds(arrow, [from, to, arrow])).toEqual([110, 50, 490, 50]);
    const animations = [Animate(to, { x: 0, y: 700 }, linear)];
    expect(getEnds(arrow, [from, to, arrow], animations)).toEqual([50, 110, 50, 690]);
  });

  test("add positions to the ends that are attached, and use them as they are for free ends", () => {
    const from = box(0, 0);
    const line = Line({ from, fromAnchor: Anchor.BOTTOM, startX: 5, endX: 300, endY: 400 });
    expect(getEnds(line, [from, line])).toEqual([55, 100, 300, 400]);
  });

  test("find objects in other groups, and in grids", () => {
    const [from, first, second] = [box(0, 0), box(0, 0), box(0, 0)];
    const group = Group([from], { x: 200, y: 200, scale: 2 });
    const row = Row([first, second], { x: 1000, y: 250, gap: 50 });
    const line = Line({ from, to: second });
    expect(getEnds(line, [group, row, line])).toEqual([400, 300, 1150, 300]);
    // The same line, in the coordinates of a group that it's in
    const inside = Line({ from, to: second });
    const outer = Group([inside], { x: 100, y: 100, scale: 0.5 });
    expect(getEnds(inside, [group, row, outer]).slice(0, 2)).toEqual([600, 400]);
  });

  test("stay in place while an object grows from nothing", () => {
    const from = box(0, 0);
    const to = Group([box(-50, -50)], { x: 600, y: 50, scale: 0 });
    const line = Line({ from, to });
    const animations = [Animate(to, { scale: 1 }, linear)];
    for (const time of [0, 300, null]) {
      expect(getEnds(line, [from, to, line], animations, time)).toEqual([100, 50, 550, 50]);
    }
  });

  test("move smoothly from one object to another, and stay where they are when detached", () => {
    const [from, to, other] = [box(0, 0), box(500, 0), box(900, 0)];
    const arrow = Arrow({ from, to });
    const objects = [from, to, other, arrow];
    const attach = Animate(arrow, { to: other }, linear);
    expect(getEnds(arrow, objects, [attach], 500)).toEqual([100, 50, 700, 50]);
    const detach = Update(arrow, { to: null });
    const move = Animate(to, { x: 1500 }, linear);
    expect(getEnds(arrow, objects, [detach, move])).toEqual([100, 50, 500, 50]);
  });
});
