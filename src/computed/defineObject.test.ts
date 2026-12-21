import { Image } from "../objects/Image";
import { UnifiedCanvasContext } from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import { createObjectRenderer } from "../renderer/browser-canvas/utils/createObjectRenderer";
import { DEFAULT_OBJECT_RENDERERS } from "../renderer/browser-canvas/utils/defaultObjectRenderers";
import { RenderObjectError } from "../renderer/browser-canvas/utils/RenderObjectError";
import { Presentation } from "../types/Presentation";
import { Size } from "../types/Size";
import { Slide } from "../types/Slide";
import { SlideObject } from "../types/SlideObject";
import { getPresentationObjects } from "../utils/presentation/getPresentationObjects";
import { defineObject } from "./defineObject";

const Badge = defineObject({
  type: "Badge",
  defaults: { picture: "star.png" },
  draw: ({ picture }) => [Image({ imagePath: picture })],
});

test("what a computed object draws is found, so that its images load", () => {
  const presentation = Presentation({ slides: [Slide({ objects: [Badge()] })] });

  const paths = getPresentationObjects(presentation).map((object) => (object as Image).imagePath);
  expect(paths).toContain("star.png");
});

test("a computed object is reported when something it draws fails, so that it can be left out", () => {
  const badge = Badge();
  const slide = Slide({ objects: [badge] });
  const renderObject = createObjectRenderer({
    buildIndex: 0,
    createPath2D: jest.fn(),
    getCurrentObject: <T extends SlideObject>(object: T) =>
      slide.objects.includes(object) ? object : undefined,
    imageById: {},
    objectRenderers: {
      ...DEFAULT_OBJECT_RENDERERS,
      Image: () => {
        throw new Error("Broken image");
      },
    },
    renderScale: 1,
    slide,
    slideSize: Size({ width: 100, height: 100 }),
  });

  let error: unknown;
  try {
    renderObject(badge, 1, {} as UnifiedCanvasContext);
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(RenderObjectError);
  expect((error as RenderObjectError).object).toBe(badge);
});
