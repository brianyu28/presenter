import type { Group, SlideObject, Text, WebView } from "presenter";

import type { Handle } from "../canvas/handles";
import type { IconName } from "../interface/icons";
import { hasTextBox } from "../text/textBox";

/** What the editor knows about a kind of object. Every part is optional, for kinds it doesn't know. */
interface ObjectKind {
  /** What it has in the list of layers */
  readonly icon?: IconName;
  /** Where it can be resized from */
  getHandles?(object: SlideObject): Handle[];
  /** Whether it's picked anywhere in its box, rather than only where it's drawn */
  readonly isPickedInBox?: boolean;
  /** What the panel shows for properties that can be left empty */
  readonly emptyLabels?: Readonly<Record<string, string>>;
}

const CORNERS: Handle[] = ["nw", "ne", "se", "sw"];
const CORNERS_AND_SIDES: Handle[] = [...CORNERS, "n", "e", "s", "w"];
const ENDS: Handle[] = ["start", "end"];

const LINE: ObjectKind = {
  getHandles: () => ENDS,
  emptyLabels: { fromAnchor: "Automatic", toAnchor: "Automatic" },
};

const OBJECT_KINDS: Partial<Record<string, ObjectKind>> = {
  Arrow: { ...LINE, icon: "arrow" },
  Chart: { isPickedInBox: true },
  Circle: { icon: "circle", getHandles: () => CORNERS },
  Equation: { icon: "equation", getHandles: () => CORNERS, isPickedInBox: true },
  Group: {
    getHandles: ({ rotation, skewX, skewY }: Group) =>
      rotation === 0 && skewX === 0 && skewY === 0 ? CORNERS : [],
    emptyLabels: { width: "Fit", height: "Fit" },
  },
  Image: {
    icon: "image",
    getHandles: () => CORNERS,
    emptyLabels: { width: "Auto", height: "Auto" },
  },
  Line: { ...LINE, icon: "line" },
  Path: { getHandles: () => CORNERS },
  Rectangle: { icon: "rectangle", getHandles: () => CORNERS_AND_SIDES },
  SVG: { getHandles: () => CORNERS },
  Table: { isPickedInBox: true },
  Text: {
    icon: "text",
    getHandles: (text: Text) =>
      hasTextBox(text)
        ? CORNERS_AND_SIDES
        : // Text only has a width when it's wrapped
          text.width === null
          ? CORNERS
          : [...CORNERS, "e", "w"],
    isPickedInBox: true,
    emptyLabels: { width: "Fit", height: "Fit", maxWidth: "None", value: "None" },
  },
  TextHighlight: { emptyLabels: { match: "All of the text", paddingX: "Auto" } },
  WebView: { getHandles: ({ rotation }: WebView) => (rotation === 0 ? CORNERS_AND_SIDES : []) },
};

export function getObjectKind({ objectType }: { readonly objectType: string }): ObjectKind {
  return OBJECT_KINDS[objectType] ?? {};
}
