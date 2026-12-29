import { Text } from "../objects/Text";
import { UnifiedCanvasContext } from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import { BoundingBox } from "../types/BoundingBox";
import { Link } from "../types/Link";
import { ObjectType } from "../types/ObjectType";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { TextUnit } from "../types/TextUnit";
import { getUnion } from "../utils/layout/getUnion";
import { getUsableLink } from "../utils/link/webAddress";
import { getDrawnLines } from "./getDrawnLines";
import { getTextBox } from "./getTextBox";

/** A link in text, or the part of it that's on one line. */
export interface TextLink {
  readonly box: BoundingBox;
  readonly link: Link;
  readonly text: string;
}

/** Returns the parts of an object's text that have links of their own, if it's text. */
export function getLinkedUnits(object: SlideObject): TextUnit[] {
  const { text } = object as Text;
  if (object.objectType !== ObjectType.TEXT || !Array.isArray(text)) {
    return [];
  }
  return text
    .flatMap((paragraph) => (Array.isArray(paragraph) ? paragraph : paragraph.units))
    .filter((unit): unit is TextUnit => typeof unit !== "string" && unit.link != null);
}

/** Returns where the links in some text are, for as much of it as is shown. */
export function getTextLinks(text: Text, ctx: UnifiedCanvasContext): TextLink[] {
  return getDrawnLines(text, getTextBox(text, ctx)).flatMap(({ baselineY, line, units }) => {
    const links: TextLink[] = [];
    let previous: Link | null = null;
    units.forEach(({ unit, x }, index) => {
      const link = getUsableLink(unit.link);
      const { bottom, top, width } = line.measurements[index]!;
      if (link !== null) {
        const box = BoundingBox({
          origin: Position({ x, y: baselineY - top }),
          size: Size({ width, height: top + bottom }),
        });
        const added = { box, link, text: unit.text };
        // A link can have parts with different styles, like a word in bold
        const isContinuing = JSON.stringify(link) === JSON.stringify(previous);
        links.push(isContinuing ? join(links.pop()!, added) : added);
      }
      previous = link;
    });
    return links;
  });
}

function join(first: TextLink, second: TextLink): TextLink {
  return {
    box: getUnion([first.box, second.box])!,
    link: first.link,
    text: first.text + second.text,
  };
}
