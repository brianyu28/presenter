import { ComputedObject, defineObject } from "../computed/defineObject";
import { blend, getPresence, matchParts } from "../computed/weighted";
import type { TextTarget } from "../text/findText";
import { Color } from "../types/Color";
import { Rectangle } from "./Rectangle";
import { Text } from "./Text";

export interface TextHighlightProps {
  /** The text object that the phrase is in. */
  readonly text: Text;
  /**
   * The phrase to highlight, like `"key"`, `{ text: "key", nth: 2 }`, `{ text: "key", in: "a key" }`
   * or `/keys?/`. It has to appear only once, unless `nth` or `in` says which. If `null`, highlights
   * all of the text.
   */
  readonly match: TextTarget | null;
  readonly color: Color;
  readonly cornerRadius: number;
  /** Pixels between the phrase and the sides of the box. If `null`, it depends on the font size. */
  readonly paddingX: number | null;
  /** Pixels between the phrase and the top and bottom of the box. */
  readonly paddingY: number;
}

export type TextHighlight = ComputedObject<TextHighlightProps>;

/**
 * A box behind a phrase in some text, like `TextHighlight({ text: quote, match: "great" })`, which
 * follows the text. It goes before the text on the slide, to be behind it. Animating `match` moves
 * it to another phrase.
 */
export const TextHighlight = /* @__PURE__ */ defineObject<TextHighlightProps>({
  type: "TextHighlight",
  defaults: {
    text: /* @__PURE__ */ Text(),
    match: null,
    color: /* @__PURE__ */ Color(255, 226, 89),
    cornerRadius: 0,
    paddingX: null,
    paddingY: 0,
  },
  references: ["text"],
  draw: ({ color, cornerRadius, paddingY }, ctx) => {
    const highlights = ctx.layouts(["text", "match", "paddingX"], ({ text, match, paddingX }) => {
      try {
        return {
          boxes: ctx.boundsOfPhrase(text, match),
          paddingX: paddingX ?? ctx.stateOf(text).fontSize * 0.1,
        };
      } catch (error) {
        // The text can change while this moves to another phrase or fades, and then only has the
        // phrase for part of that time
        if (ctx.transition("match") !== null || ctx.transition("opacity") !== null) {
          return { boxes: [], paddingX: 0 };
        }
        throw error;
      }
    });
    const lines = matchParts(
      highlights,
      ({ boxes, paddingX }) => boxes.map((box) => ({ ...box, paddingX })),
      () => "line",
    );
    return lines.map((line) =>
      Rectangle({
        x: blend(line, ({ origin, paddingX }) => origin.x - paddingX),
        y: blend(line, ({ origin }) => origin.y) - paddingY,
        width: blend(line, ({ size, paddingX }) => size.width + paddingX * 2),
        height: blend(line, ({ size }) => size.height) + paddingY * 2,
        rotation: blend(line, ({ rotation }) => rotation),
        cornerRadius,
        fillColor: color,
        opacity: getPresence(line),
      }),
    );
  },
});
