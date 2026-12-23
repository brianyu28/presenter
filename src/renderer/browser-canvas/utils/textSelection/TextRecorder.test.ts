import { Mask } from "../../../../objects/Mask";
import { Text } from "../../../../objects/Text";
import { BoundingBox } from "../../../../types/BoundingBox";
import { Presentation } from "../../../../types/Presentation";
import { Size } from "../../../../types/Size";
import { Slide } from "../../../../types/Slide";
import { SlideObject } from "../../../../types/SlideObject";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { createPath2D } from "../createPath2D";
import { DEFAULT_OBJECT_RENDERERS } from "../defaultObjectRenderers";
import { drawSlide } from "../drawSlide";
import { TextRecorder } from "./TextRecorder";

const SIZE = Size({ width: 1000, height: 1000 });

/** Returns what copying all of a slide's text gives. Characters are 10 pixels wide, and 10 tall. */
function getCopiedText(objects: SlideObject[]): string {
  const canvas = { width: SIZE.width } as HTMLCanvasElement;
  const context = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => target[key] ?? (() => {}),
  });
  Object.assign(context, {
    canvas,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    measureText: (text: string) => ({
      width: text.length * 10,
      fontBoundingBoxAscent: 8,
      fontBoundingBoxDescent: 2,
    }),
  });
  const recorder = new TextRecorder(canvas, BoundingBox({ size: SIZE }));
  drawSlide({
    ctx: { type: "browser", context } as unknown as UnifiedCanvasContext,
    presentation: Presentation({ size: SIZE, slides: [Slide({ objects })] }),
    slideIndex: 0,
    buildIndex: 0,
    createPath2D,
    imageById: {},
    objectRenderers: recorder.watch(DEFAULT_OBJECT_RENDERERS),
  });
  return recorder.lines
    .map(({ separator, units }) => units.map(({ text }) => text).join("") + separator)
    .join("");
}

describe("TextRecorder", () => {
  test("joins lines that wrap, and leaves others apart", () => {
    const text = Text("one two\nthree", { fontSize: 10, width: 50 });
    expect(getCopiedText([text, Text("four", { fontSize: 10, y: 500 })])).toBe(
      "one two\nthree\nfour",
    );
  });

  test("leaves out text that can't be seen", () => {
    const style = { fontSize: 10 };
    expect(
      getCopiedText([
        Text("shown", style),
        Text("transparent", { ...style, opacity: 0 }),
        Text("typed so far", { ...style, y: 100, length: 5 }),
        Text("off the slide", { ...style, x: 1200 }),
        Mask([Text("in the mask", style), Text("outside of it", { ...style, y: 300 })], {
          width: 200,
          height: 200,
        }),
      ]),
    ).toBe("shown\ntyped\nin the mask");
  });
});
