import { Text } from "../../../../objects/Text";
import { getLinkedUnits, getTextLinks } from "../../../../text/getTextLinks";
import { BoundingBox } from "../../../../types/BoundingBox";
import { Link } from "../../../../types/Link";
import { SlideObject } from "../../../../types/SlideObject";
import { getUsableLink } from "../../../../utils/link/webAddress";
import { BrowserCanvasObjectRendererArgs } from "../../types/BrowserCanvasObjectRenderer";

/** Where a link is, in the coordinates that its object is drawn with. */
export interface LinkArea {
  readonly box: BoundingBox;
  readonly link: Link;
  /** What it says, or `null` if it's the whole object */
  readonly text: string | null;
}

/** Whether an object is a link, or is text with links in it. */
export function hasLinks(object: SlideObject): boolean {
  return object.link != null || getLinkedUnits(object).length > 0;
}

/** Returns the areas of an object that are links, with ones that are on top of others last. */
export function getLinkAreas({
  ctx,
  object,
  place,
}: Pick<BrowserCanvasObjectRendererArgs<SlideObject>, "ctx" | "object" | "place">): LinkArea[] {
  const link = getUsableLink(object.link);
  const box = link === null ? null : place.getBox();
  return [
    ...(link !== null && box !== null ? [{ box, link, text: null }] : []),
    ...(getLinkedUnits(object).length > 0 ? getTextLinks(object as Text, ctx) : []),
  ];
}
