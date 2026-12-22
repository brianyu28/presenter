import { Grid } from "../../objects/Grid";
import { Group } from "../../objects/Group";
import { Rectangle } from "../../objects/Rectangle";
import type { UnifiedCanvasContext } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import type { UnifiedPath2D } from "../../renderer/browser-canvas/types/UnifiedPath2D";
import { createObjectRenderer } from "../../renderer/browser-canvas/utils/createObjectRenderer";
import { DEFAULT_OBJECT_RENDERERS } from "../../renderer/browser-canvas/utils/defaultObjectRenderers";
import { Anchor } from "../../types/Anchor";
import { Size } from "../../types/Size";
import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { getObjectState } from "../presentation/getObjectState";
import { getObjectBounds } from "./getObjectBounds";

type Box = [x: number, y: number, width: number, height: number];

const slideSize = Size({ width: 1000, height: 1000 });

/** Two rectangles that cover a 200 by 170 box, from a position in the group that they're in. */
const card = (x = 0, y = 0) => [
  Rectangle({ x, y, width: 200, height: 100 }),
  Rectangle({ x, y: y + 120, width: 100, height: 50 }),
];

function getReportedBox(object: SlideObject): Box | null {
  const bounds = getObjectBounds(object, {
    ctx: {} as UnifiedCanvasContext,
    getCurrentObject: () => undefined,
    imageById: {},
    slideSize,
  });
  return bounds && [bounds.origin.x, bounds.origin.y, bounds.size.width, bounds.size.height];
}

/** Returns the box around the rectangles that are drawn for an object. */
function getDrawnBox(object: SlideObject): Box {
  let transform = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
  const saved: (typeof transform)[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  const context = {
    save: () => saved.push(transform),
    restore: () => (transform = saved.pop()!),
    rotate: () => undefined,
    transform: () => undefined,
    translate: (x: number, y: number) => {
      const { scaleX, scaleY } = transform;
      transform = {
        ...transform,
        x: transform.x + x * scaleX,
        y: transform.y + y * scaleY,
      };
    },
    scale: (x: number, y: number) => {
      transform = { ...transform, scaleX: transform.scaleX * x, scaleY: transform.scaleY * y };
    },
  };
  const slide = Slide({ objects: [object] });
  const objectState = getObjectState({ slide, buildIndex: 0, buildTime: null });
  const drawObject = createObjectRenderer({
    buildIndex: 0,
    createPath2D: () => ({}) as UnifiedPath2D,
    getCurrentObject: <T extends SlideObject>(child: T) => objectState.get(child) as T | undefined,
    imageById: {},
    objectRenderers: {
      ...DEFAULT_OBJECT_RENDERERS,
      Rectangle: ({ object: { x, y, width, height } }) => {
        xs.push(...[x, x + width].map((value) => transform.x + value * transform.scaleX));
        ys.push(...[y, y + height].map((value) => transform.y + value * transform.scaleY));
      },
    },
    renderScale: 1,
    slide,
    slideSize,
  });
  drawObject(object, 1, { context } as unknown as UnifiedCanvasContext);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
}

const at = (x: number, y: number, anchor: Anchor) => ({ x, y, anchor });
const fit = { width: null, height: null };

/** Returns a centered group that fits a card, after a change to the card's first rectangle. */
function changedCard(change: Partial<Rectangle>): SlideObject {
  const [first, second] = card() as [Rectangle, Rectangle];
  return Group([{ ...first, ...change }, second], { ...at(500, 500, Anchor.CENTER), ...fit });
}

describe("getObjectBounds", () => {
  test.each<[string, SlideObject, Box, Box?]>([
    [
      "an unsized group",
      Group(card(50, 20), { ...at(100, 200, Anchor.CENTER), scale: 2 }),
      [200, 240, 400, 340],
    ],
    [
      "a grid of unsized groups",
      Grid({ items: [Group(card()), Group(card(50, 20)), Group(card(-100, -85))], gapX: 40 }),
      [0, 0, 680, 170],
    ],
    [
      "a group with a size that isn't its contents'",
      Group(card(30, 30), { ...at(100, 100, Anchor.CENTER), width: 50, height: 40, scale: 2 }),
      [50, 60, 100, 80],
      [110, 120, 400, 340],
    ],
    ...[card(), card(50, 20), card(-100, -85)].flatMap((objects): [string, SlideObject, Box][] => {
      const group = (anchor: Anchor) => Group(objects, { ...at(500, 500, anchor), ...fit });
      const start = `a fitted group of contents at ${objects[0]!.x}`;
      return [
        [`${start} by its top left`, group(Anchor.TOP_LEFT), [500, 500, 200, 170]],
        [`${start} by its center`, group(Anchor.CENTER), [400, 415, 200, 170]],
        [`${start} by its bottom right`, group(Anchor.BOTTOM_RIGHT), [300, 330, 200, 170]],
      ];
    }),
    [
      "a fitted group that's scaled and flipped around its center",
      Group(card(50, 20), { ...at(500, 500, Anchor.CENTER), ...fit, scale: 2, scaleX: -1 }),
      [300, 330, 400, 340],
    ],
    [
      "a fitted group that's flipped around its corner",
      Group(card(50, 20), { ...at(500, 500, Anchor.TOP_LEFT), ...fit, scaleX: -1 }),
      [300, 500, 200, 170],
    ],
    [
      "a group that only fits its contents' width",
      Group(card(50, 20), { ...at(500, 500, Anchor.TOP_LEFT), width: null, height: 10 }),
      [500, 500, 200, 10],
      [500, 520, 200, 170],
    ],
    ["a fitted group with something invisible", changedCard({ opacity: 0 }), [400, 415, 200, 170]],
    ["a fitted group whose contents moved", changedCard({ x: 100 }), [350, 415, 300, 170]],
    [
      "a grid of one group, like the group fitted",
      Grid({ items: [Group(card(50, 20))], ...at(500, 500, Anchor.CENTER) }),
      [400, 415, 200, 170],
    ],
    [
      "a grid of fitted groups",
      Grid({
        items: [card(), card(50, 20)].map((objects) =>
          Group(objects, { anchor: Anchor.CENTER, ...fit }),
        ),
        gapX: 40,
      }),
      [0, 0, 440, 170],
    ],
  ])("measures %s", (_, object, reported, drawn = reported) => {
    expect(getReportedBox(object)).toEqual(reported);
    expect(getDrawnBox(object)).toEqual(drawn);
  });

  test("measures an empty group as nothing, where it is", () => {
    expect(getReportedBox(Group([], { x: 5, y: 6 }))).toEqual([5, 6, 0, 0]);
    expect(getReportedBox(Group([], { x: 5, y: 6, ...fit }))).toEqual([5, 6, 0, 0]);
  });

  test("a group's size is a number in types, unless it's given `null`", () => {
    const sized: number = Group([], { x: 1 }).width;
    // @ts-expect-error -- It fits its contents
    const fitted: number = Group([], { width: null }).width;
    expect([sized, fitted]).toEqual([0, null]);
  });
});
