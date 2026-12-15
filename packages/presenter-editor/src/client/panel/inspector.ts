import { isUnitFraction } from "../values";
import { Child, createElement } from "../interface/dom";

/** A section of the inspector, with the properties that it shows in order. */
interface PropertyGroup {
  readonly name: string;
  readonly keys: readonly string[];
  /** Properties that are rarely changed, so are only shown when asked for or set in code */
  readonly minorKeys?: readonly string[];
  readonly isMinor?: boolean;
}

const GROUPS: readonly PropertyGroup[] = [
  {
    name: "Text",
    keys: ["text", "fontFamily", "fontSize", "fontWeight", "color", "alignment"],
    minorKeys: [
      "fontStyle",
      "fontVariant",
      "lineSpacing",
      "letterSpacing",
      "ligatures",
      "subscript",
      "superscript",
      "length",
    ],
  },
  {
    name: "Layout",
    keys: [
      "x",
      "y",
      "startX",
      "startY",
      "endX",
      "endY",
      "width",
      "height",
      "radius",
      "cornerRadius",
      "anchor",
    ],
  },
  {
    name: "Appearance",
    keys: ["fillColor", "strokeColor", "color", "strokeWidth", "opacity"],
    minorKeys: ["drawn", "isRounded", "isRoundedLineJoin", "isDrawnFromCenter", "pathLength"],
  },
  {
    name: "Transform",
    keys: ["rotation", "scale", "scaleX", "scaleY", "skewX", "skewY"],
    minorKeys: [
      "rotateOriginX",
      "rotateOriginY",
      "skewOriginX",
      "skewOriginY",
      "rotateOriginPreviewSize",
      "skewOriginPreviewSize",
      "previewColor",
    ],
    isMinor: true,
  },
];

/** Short names for properties, to fit in the inspector. The property's own name is its tooltip. */
const LABELS: Record<string, string> = {
  x: "X",
  y: "Y",
  startX: "X1",
  startY: "Y1",
  endX: "X2",
  endY: "Y2",
  width: "W",
  height: "H",
  radius: "R",
  cornerRadius: "Corner",
  strokeWidth: "Stroke",
  fillColor: "Fill",
  strokeColor: "Stroke",
  color: "Color",
  fontFamily: "Font",
  fontSize: "Size",
  fontWeight: "Weight",
  fontStyle: "Style",
  lineSpacing: "Line",
  letterSpacing: "Letter",
  rotation: "Rotate",
  scaleX: "Scale X",
  scaleY: "Scale Y",
  skewX: "Skew X",
  skewY: "Skew Y",
  isRounded: "Rounded",
  isRoundedLineJoin: "Round joins",
  isDrawnFromCenter: "From center",
  pathLength: "Length",
  alignment: "Align",
};

/** Properties whose values are usually between 0 and 1, so change in smaller steps. */
const FRACTION_KEYS = /^(opacity|scale|drawn|lineSpacing|length)/;

interface GroupedProperties {
  readonly name: string;
  readonly main: [string, unknown][];
  readonly minor: [string, unknown][];
  readonly isMinor: boolean;
}

/** Sorts an object's properties into the inspector's sections. */
export function groupProperties(
  objectType: string,
  properties: [string, unknown][],
  isSetInCode: (key: string) => boolean,
): GroupedProperties[] {
  const remaining = new Map(properties);
  const take = (keys: readonly string[]) =>
    keys.flatMap((key): [string, unknown][] => {
      if (!remaining.has(key)) {
        return [];
      }
      const value = remaining.get(key);
      remaining.delete(key);
      return [[key, value]];
    });
  const groups = GROUPS.filter(({ name }) => name !== "Text" || objectType === "Text").map(
    ({ isMinor = false, keys, minorKeys = [], name }) => {
      const main = take(keys);
      const minor = take(minorKeys);
      // Anything that the code sets is worth seeing
      const shown = minor.filter(([key]) => isSetInCode(key));
      return {
        name,
        main: [...main, ...shown],
        minor: minor.filter((entry) => !shown.includes(entry)),
        isMinor: isMinor && !main.some(([key]) => isSetInCode(key)),
      };
    },
  );
  const other = [...remaining];
  return [
    ...groups,
    {
      name: "Other",
      main: other.filter(([key]) => isSetInCode(key)),
      minor: other.filter(([key]) => !isSetInCode(key)),
      isMinor: false,
    },
  ].filter(({ main, minor }) => main.length + minor.length > 0);
}

function getPropertyLabel(key: string): string {
  return (
    LABELS[key] ??
    key
      .replace(/^is(?=[A-Z])/, "")
      .replace(/(?<=[a-z])(?=[A-Z])/g, " ")
      .replace(/^./, (letter) => letter.toUpperCase())
  );
}

interface FieldProps {
  readonly key: string;
  readonly input: HTMLElement;
  /** Code that the value comes from, which opens the code when it's clicked */
  readonly hint: Child;
  readonly isAnimated: boolean;
  readonly isLocked: boolean;
}

/** Creates a labelled control for a property. Numbers are compact, so that two fit in a row. */
export function createField({ hint, input, isAnimated, isLocked, key }: FieldProps): HTMLElement {
  const isNumber = input instanceof HTMLInputElement && input.type === "number";
  const label = createElement("label", { title: key }, [getPropertyLabel(key)]);
  const field = createElement(
    "div",
    {
      className: [
        "field",
        isNumber ? "number" : "wide",
        isAnimated && "animated",
        isLocked && "locked",
      ]
        .filter(Boolean)
        .join(" "),
    },
    [isNumber ? createElement("div", { className: "number-box" }, [label, input]) : label],
  );
  if (!isNumber) {
    field.append(input);
  }
  if (hint) {
    field.append(hint);
  }
  label.addEventListener("click", () => input.focus());
  return field;
}

/** Lets a number be changed by dragging its label sideways, showing it as it changes. */
export function makeScrubbable(
  label: HTMLElement,
  input: HTMLInputElement,
  key: string,
  onPreview: (value: number) => void,
  onCommit: (value: number) => void,
  onCancel: () => void,
): void {
  label.classList.add("scrub");
  label.addEventListener("pointerdown", (event) => {
    if (input.disabled || event.button !== 0 || !Number.isFinite(input.valueAsNumber)) {
      return;
    }
    event.preventDefault();
    const startValue = input.valueAsNumber;
    const startX = event.clientX;
    const step = FRACTION_KEYS.test(key) ? 0.01 : 1;
    const places = step < 1 ? 2 : 0;
    let value = startValue;
    let hasMoved = false;
    label.setPointerCapture(event.pointerId);
    // The panel can be redrawn while scrubbing, so this also listens on the window
    const listeners = new AbortController();
    const { signal } = listeners;
    const onMove = (moveEvent: PointerEvent) => {
      const distance = moveEvent.clientX - startX;
      if (!hasMoved && Math.abs(distance) < 3) {
        return;
      }
      hasMoved = true;
      document.body.classList.add("scrubbing");
      const multiplier = moveEvent.shiftKey ? 10 : moveEvent.altKey ? 0.1 : 1;
      const rounded = Number((startValue + distance * step * multiplier).toFixed(places + 1));
      value = step < 1 && isUnitFraction(key) ? Math.min(1, Math.max(0, rounded)) : rounded;
      input.value = String(value);
      onPreview(value);
    };
    const finish = (isCancelled: boolean) => {
      if (signal.aborted) {
        return;
      }
      listeners.abort();
      document.body.classList.remove("scrubbing");
      if (!hasMoved) {
        input.focus();
        input.select();
      } else if (isCancelled || value === startValue) {
        input.value = String(startValue);
        onCancel();
      } else {
        onCommit(value);
      }
    };
    const onKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") {
        keyEvent.stopPropagation();
        finish(true);
        if (label.hasPointerCapture(event.pointerId)) {
          label.releasePointerCapture(event.pointerId);
        }
      }
    };
    window.addEventListener("pointermove", onMove, { signal });
    window.addEventListener("pointerup", () => finish(false), { signal });
    window.addEventListener("pointercancel", () => finish(true), { signal });
    label.addEventListener("lostpointercapture", () => finish(false), { signal });
    window.addEventListener("keydown", onKey, { capture: true, signal });
  });
}
