import type { Group, SlideObject, Text } from "presenter";

import type { Handle } from "../canvas/handles";
import type { IconName } from "../interface/icons";
import { hasTextBox } from "../text/textBox";

/** What the editor knows about a kind of object. Every part is optional, for kinds it doesn't know. */
interface ObjectKind {
  /** What it has in the list of layers */
  readonly icon?: IconName;
  /** Where it can be resized from, while it isn't turned */
  getHandles?(object: SlideObject): Handle[];
  /** Whether it can still be resized once it has a scale, which dragging takes into account */
  readonly isResizedWithScale?: boolean;
  /** Whether it's picked anywhere in its box, rather than only where it's drawn */
  readonly isPickedInBox?: boolean;
  /** Whether it's measured by its box, rather than by everything it draws */
  readonly isMeasuredByBox?: boolean;
  /** The color that can be a gradient instead */
  readonly fillKey?: string;
  /** What the panel shows for properties that can be left empty */
  readonly emptyLabels?: Readonly<Record<string, string>>;
}

const CORNERS: Handle[] = ["nw", "ne", "se", "sw"];
const CORNERS_AND_SIDES: Handle[] = [...CORNERS, "n", "e", "s", "w"];
const ENDS: Handle[] = ["start", "end"];

const LINE: ObjectKind = {
  getHandles: () => ENDS,
  emptyLabels: {
    fromAnchor: "Automatic",
    toAnchor: "Automatic",
    startAngle: "Automatic",
    endAngle: "Automatic",
  },
};

/** What marks part of a slide, which only has a size of its own while it isn't around an object */
const MARKED_AREA: ObjectKind = {
  getHandles: (object) => ("around" in object && object.around === null ? CORNERS_AND_SIDES : []),
  emptyLabels: { gapX: "Same", gapY: "Same" },
};

const OBJECT_KINDS: Partial<Record<string, ObjectKind>> = {
  Arrow: { ...LINE, icon: "arrow" },
  Chart: { isPickedInBox: true },
  Circle: { icon: "circle", fillKey: "fillColor", getHandles: () => CORNERS },
  Equation: { icon: "equation", getHandles: () => CORNERS, isPickedInBox: true },
  Group: {
    getHandles: ({ skewX, skewY }: Group) => (skewX === 0 && skewY === 0 ? CORNERS : []),
    isResizedWithScale: true,
    emptyLabels: {
      ...{ width: "Fit", height: "Fit" },
      ...{ rotateOriginX: "Center", rotateOriginY: "Center" },
      ...{ skewOriginX: "Center", skewOriginY: "Center" },
    },
  },
  Image: {
    icon: "image",
    getHandles: () => CORNERS,
    emptyLabels: { width: "Auto", height: "Auto" },
  },
  Line: { ...LINE, icon: "line" },
  Outline: { ...MARKED_AREA, fillKey: "fillColor" },
  Path: { fillKey: "fillColor", getHandles: () => CORNERS },
  Polygon: { fillKey: "fillColor" },
  Rectangle: { icon: "rectangle", fillKey: "fillColor", getHandles: () => CORNERS_AND_SIDES },
  // It dims the rest of the slide, which would otherwise count as part of it
  Spotlight: { ...MARKED_AREA, isMeasuredByBox: true },
  SVG: { getHandles: () => CORNERS },
  Table: { isPickedInBox: true },
  Text: {
    icon: "text",
    fillKey: "backgroundColor",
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
  Video: {
    icon: "video",
    getHandles: () => CORNERS,
    emptyLabels: { width: "Auto", height: "Auto", time: "Wherever it is" },
  },
  WebView: { getHandles: () => CORNERS_AND_SIDES },
};

/** Properties that objects don't have until they're given one, and that are left out to clear them. */
export const OMITTED_KEYS: ReadonlySet<string> = new Set(["key", "link"]);

export function getObjectKind({ objectType }: { readonly objectType: string }): ObjectKind {
  return OBJECT_KINDS[objectType] ?? {};
}

/** Returns where an object can be resized from, as it is now. */
export function getHandles(object: SlideObject): Handle[] {
  const { getHandles, isResizedWithScale = false } = getObjectKind(object);
  // Before Presenter.js 0.20, most objects didn't have these
  const { rotation = 0, scale = 1 } = object as Partial<SlideObject>;
  return rotation === 0 && (scale === 1 || isResizedWithScale) ? (getHandles?.(object) ?? []) : [];
}
