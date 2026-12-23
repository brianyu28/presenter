import { Text } from "../objects/Text";
import { UnifiedCanvasContext } from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import { getTextBlock } from "./getTextBlock";

/** A canvas where every character is 10 pixels wide. */
const ctx = {
  context: {
    measureText: (text: string) => ({
      width: text.length * 10,
      fontBoundingBoxAscent: 8,
      fontBoundingBoxDescent: 2,
    }),
  },
} as unknown as UnifiedCanvasContext;

const getWidth = (props: Partial<Text>) =>
  getTextBlock(Text("one two three", props), ctx).size.width;

describe("getTextBlock", () => {
  test("fits wrapped lines up to a maximum width, including padding", () => {
    expect(getWidth({ width: 100, paddingX: 5 })).toBe(90);
    expect(getWidth({ maxWidth: 100, paddingX: 5 })).toBe(70);
    expect(getWidth({ maxWidth: 500, paddingX: 5 })).toBe(130);
    expect(getWidth({ width: 100, maxWidth: 80 })).toBe(100);
  });
});
