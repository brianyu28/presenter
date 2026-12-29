import { defined } from "../utils/core/defined";
import { Link } from "./Link";
import { TextStyle } from "./TextStyle";

/** A possibly styled piece of text inside of a text object. */
export interface TextUnit extends Partial<TextStyle> {
  /**
   * Where clicking the text goes: a web address, which opens in a new tab, or a slide, like
   * `{ slide: "Results" }`. It looks the same as other text, unless it has a style of its own.
   */
  readonly link?: Link | null;
  readonly text: string;
}

export function TextUnit(text: string, props: Partial<Omit<TextUnit, "text">> = {}): TextUnit {
  return {
    ...defined(props),
    text,
  };
}
