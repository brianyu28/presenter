import { isUnitFraction } from "../values";
import { Child, createElement } from "../interface/dom";
import { isInThreeScene } from "../three/threeApi";

/** A section of the inspector, with the properties that it shows in order. */
interface PropertyGroup {
  readonly name: string;
  readonly keys: readonly string[];
  /** Properties that are rarely changed, so are only shown when asked for or set in code */
  readonly minorKeys?: readonly string[];
  readonly isMinor?: boolean;
  /** The only kind of object that the section is for, if it's just for one */
  readonly objectType?: string;
}

const TRANSFORM_GROUP: PropertyGroup = {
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
};

const LINK_GROUP: PropertyGroup = { name: "Link", keys: ["link"], isMinor: true };

const TRANSITION_GROUP: PropertyGroup = { name: "Transition", keys: ["key"], isMinor: true };

const GROUPS: readonly PropertyGroup[] = [
  {
    name: "Text",
    keys: ["text", "value", "format", "alignment", "lineSpacing"],
    minorKeys: ["length", "paragraphs"],
    objectType: "Text",
  },
  {
    name: "Font",
    keys: ["fontFamily", "fontSize", "fontWeight", "fontStyle", "color", "letterSpacing"],
    minorKeys: [
      "ligatures",
      "underline",
      "strikethrough",
      "subscript",
      "superscript",
      "fontVariant",
    ],
    objectType: "Text",
  },
  {
    name: "Box",
    keys: [
      "backgroundColor",
      "borderColor",
      "borderWidth",
      "cornerRadius",
      "paddingX",
      "paddingY",
      "verticalAlignment",
    ],
    isMinor: true,
    objectType: "Text",
  },
  {
    name: "Equation",
    keys: ["latex", "fontSize", "display"],
    objectType: "Equation",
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
      "fromAnchor",
      "toAnchor",
      "gap",
      "gapX",
      "gapY",
      "route",
      "startAngle",
      "endAngle",
    ],
    minorKeys: ["maxWidth"],
  },
  {
    name: "Appearance",
    keys: ["fillColor", "strokeColor", "color", "strokeWidth", "opacity"],
    minorKeys: [
      "drawn",
      "isRounded",
      "isRoundedLineJoin",
      "isDrawnFromCenter",
      "dashLength",
      "dashGap",
      "pathLength",
    ],
  },
  TRANSFORM_GROUP,
  LINK_GROUP,
  TRANSITION_GROUP,
];

/** Sections for objects in 3D scenes, which are placed in 3D. */
const THREE_GROUPS: readonly PropertyGroup[] = [
  { name: "Position", keys: ["x", "y", "z"] },
  { name: "Rotation", keys: ["rotationX", "rotationY", "rotationZ"] },
  { name: "Scale", keys: ["scale"], minorKeys: ["scaleX", "scaleY", "scaleZ"] },
  { name: "Clip", keys: ["clip", "clipTime", "isLooped"] },
  {
    name: "Appearance",
    keys: ["color", "materialColor", "opacity"],
    minorKeys: ["wireframe", "doubleSided"],
  },
  TRANSITION_GROUP,
];

const THREE_SCENE_GROUPS: readonly PropertyGroup[] = [
  { name: "Layout", keys: ["x", "y", "width", "height", "anchor"] },
  {
    name: "Camera",
    keys: ["cameraX", "cameraY", "cameraZ", "targetX", "targetY", "targetZ", "cameraFov"],
    minorKeys: ["cameraType", "cameraOrthographicHeight", "cameraNear", "cameraFar"],
  },
  {
    name: "Lighting",
    keys: [
      "directionalLightIntensity",
      "ambientLightIntensity",
      "environmentLightIntensity",
      "shadows",
      "shadowFloorY",
      "toneMapping",
    ],
    minorKeys: [
      "directionalLightX",
      "directionalLightY",
      "directionalLightZ",
      "directionalLightColor",
      "ambientLightColor",
      "shadowFloorOpacity",
      "exposure",
    ],
  },
  { name: "Appearance", keys: ["backgroundColor", "opacity"] },
  TRANSFORM_GROUP,
  LINK_GROUP,
  TRANSITION_GROUP,
];

/** Names for properties, to show above their fields. The property's own name is its tooltip. */
const LABELS: Record<string, string> = {
  x: "X",
  y: "Y",
  startX: "X1",
  startY: "Y1",
  endX: "X2",
  endY: "Y2",
  fromAnchor: "Start side",
  toAnchor: "End side",
  startAngle: "Start angle",
  endAngle: "End angle",
  width: "Width",
  height: "Height",
  maxWidth: "Max width",
  radius: "Radius",
  cornerRadius: "Corner",
  strokeWidth: "Stroke width",
  fillColor: "Fill",
  backgroundColor: "Background",
  borderColor: "Border",
  borderWidth: "Border width",
  gapX: "Gap X",
  gapY: "Gap Y",
  paddingX: "Padding X",
  paddingY: "Padding Y",
  verticalAlignment: "Vertical align",
  strokeColor: "Stroke",
  color: "Color",
  fontFamily: "Font",
  fontSize: "Size",
  fontWeight: "Weight",
  fontStyle: "Style",
  lineSpacing: "Line spacing",
  letterSpacing: "Letter spacing",
  value: "Value",
  format: "Format",
  length: "Letters shown",
  paragraphs: "Paragraphs shown",
  bulletedList: "Bulleted list",
  marker: "Bullet",
  indent: "Indent",
  level: "Level",
  spaceBefore: "Space above",
  rotation: "Rotation",
  scaleX: "Scale X",
  scaleY: "Scale Y",
  skewX: "Skew X",
  skewY: "Skew Y",
  isRounded: "Rounded",
  isRoundedLineJoin: "Round joins",
  isDrawnFromCenter: "From center",
  dashLength: "Dash length",
  dashGap: "Dash gap",
  pathLength: "Length",
  alignment: "Align",
  z: "Z",
  rotationX: "X",
  rotationY: "Y",
  rotationZ: "Z",
  scaleZ: "Scale Z",
  materialColor: "Material color",
  clipTime: "Time (ms)",
  isLooped: "Loop",
  cameraX: "Camera X",
  cameraY: "Camera Y",
  cameraZ: "Camera Z",
  targetX: "Look at X",
  targetY: "Look at Y",
  targetZ: "Look at Z",
  cameraFov: "Field of view",
  directionalLightIntensity: "Sunlight",
  ambientLightIntensity: "Ambient light",
  environmentLightIntensity: "Studio light",
  shadowFloorY: "Shadow floor",
  shadowFloorOpacity: "Shadow darkness",
  toneMapping: "Tone mapping",
};

/** Properties whose values are usually between 0 and 1, so change in smaller steps. */
const FRACTION_KEYS =
  /^(opacity|scale|drawn|lineSpacing|length|exposure|shadowFloorOpacity|\w+LightIntensity)/;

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
  /** Whether a property that's usually shown is rarely needed for this object */
  isMinorHere: (key: string) => boolean = () => false,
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
  const isInScene = isInThreeScene({ objectType });
  if (isInScene) {
    // They turn around each axis instead, and only the whole scene can be a link
    remaining.delete("rotation");
    remaining.delete("link");
  }
  const definitions =
    objectType === "ThreeScene" ? THREE_SCENE_GROUPS : isInScene ? THREE_GROUPS : GROUPS;
  const groups = definitions
    .filter((group) => group.objectType === undefined || group.objectType === objectType)
    .map(({ isMinor = false, keys, minorKeys = [], name }) => {
      const taken = take(keys);
      const main = taken.filter(([key]) => !isMinorHere(key));
      const minor = [...taken.filter((entry) => !main.includes(entry)), ...take(minorKeys)];
      // Anything that the code sets is worth seeing
      const shown = minor.filter(([key]) => isSetInCode(key));
      return {
        name,
        main: [...main, ...shown],
        minor: minor.filter((entry) => !shown.includes(entry)),
        isMinor: isMinor && !main.some(([key]) => isSetInCode(key)),
      };
    });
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

export function getPropertyLabel(key: string): string {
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
  /** What to call the property, if it's not what it's usually called */
  readonly label?: string;
  readonly input: HTMLElement;
  /** Code that the value comes from, which opens the code when it's clicked */
  readonly hint: Child;
  readonly isAnimated: boolean;
  readonly isLocked: boolean;
  /** Whether the field takes the whole width of the panel. Short values take half of it. */
  readonly isWide?: boolean;
}

/** Creates a labelled control for a property. */
export function createField({
  hint,
  input,
  isAnimated,
  isLocked,
  isWide = isWideInput(input),
  key,
  label: name = getPropertyLabel(key),
}: FieldProps): HTMLElement {
  const classNames = ["field", isAnimated && "animated", isLocked && "locked"];
  if (input instanceof HTMLInputElement && input.type === "checkbox") {
    // A checkbox's label goes after it, as it does everywhere else
    return createElement("div", { className: [...classNames, "check"].filter(Boolean).join(" ") }, [
      createElement("label", { title: key }, [input, name]),
      hint,
    ]);
  }
  // Every other kind of field has its label above it, so that labels are never cut short
  const label = createElement("label", { title: key }, [name]);
  label.addEventListener("click", () => input.focus());
  return createElement(
    "div",
    { className: [...classNames, isWide && "wide"].filter(Boolean).join(" ") },
    [label, input, hint],
  );
}

/** Whether a field needs the whole width of the panel, rather than half of it. */
function isWideInput(input: HTMLElement): boolean {
  const isNarrow =
    (input instanceof HTMLInputElement && input.type === "number") ||
    input instanceof HTMLSelectElement ||
    input.classList.contains("color-field");
  return !isNarrow;
}

/** Lets a number be changed by dragging its label sideways, showing it as it changes. */
export function makeScrubbable(
  label: HTMLElement,
  input: HTMLInputElement,
  key: string,
  onPreview: (value: number) => void,
  onCommit: (value: number) => void,
  onCancel: () => void,
  /** How much the number changes for each pixel */
  step = FRACTION_KEYS.test(key) ? 0.01 : 1,
): void {
  label.classList.add("scrub");
  label.addEventListener("pointerdown", (event) => {
    if (input.disabled || event.button !== 0 || !Number.isFinite(input.valueAsNumber)) {
      return;
    }
    event.preventDefault();
    const startValue = input.valueAsNumber;
    const startX = event.clientX;
    const places = Math.max(0, -Math.round(Math.log10(step)));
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
