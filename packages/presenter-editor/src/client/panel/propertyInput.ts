import { createColorInput, PaletteColor } from "./colorInput";
import { createFillInput } from "./fillInput";
import { createElement } from "../interface/dom";
import { getObjectKind } from "../session/objectKinds";
import {
  getString,
  getStyledText,
  getTextContent,
  replaceString,
  withPlaceholder,
} from "../text/styledText";
import { areEqual, ENUMS, getChoiceLabel, isColor, isGradient } from "../values";

/**
 * Properties with a few choices that are written as text, rather than as constants. A custom object
 * can have a property with the same name, so its value has to be one of these.
 */
const TEXT_CHOICES: Record<string, readonly string[]> = {
  layer: ["above", "below"],
  overflow: ["hidden", "visible"],
  toneMapping: ["none", "neutral", "aces", "agx"],
  cameraType: ["perspective", "orthographic"],
};

/** What the panel shows for properties that any kind of object can leave empty */
const EMPTY_LABELS: Record<string, string> = {
  dashGap: "Same",
  key: "None",
  link: "None",
  shadowFloorY: "None",
};

/** The ID of a list of fonts that the presentation uses, for suggestions */
export const FONT_LIST_ID = "font-families";

const FONT_WEIGHTS = new Map([
  [100, "Thin"],
  [200, "Extra light"],
  [300, "Light"],
  [400, "Regular"],
  [500, "Medium"],
  [600, "Semibold"],
  [700, "Bold"],
  [800, "Extra bold"],
  [900, "Black"],
]);

/**
 * Creates an input for a property's value, or returns null if it's a kind of value that can't be
 * edited. Calls `onChange` once an edit is finished.
 */
export function createPropertyInput(
  key: string,
  value: unknown,
  onChange: (value: unknown) => void,
  getPalette: () => PaletteColor[] = () => [],
  objectType = "",
): HTMLElement | null {
  const submit = (newValue: unknown) => {
    if (!areEqual(newValue, value)) {
      onChange(newValue);
    }
  };

  const choices = TEXT_CHOICES[key];
  if (choices !== undefined && typeof value === "string" && choices.includes(value)) {
    const select = createElement(
      "select",
      { onchange: () => submit(select.value) },
      choices.map((choice) =>
        createElement("option", { value: choice, selected: choice === value }, [choice]),
      ),
    );
    return select;
  }

  const emptyLabel = EMPTY_LABELS[key] ?? getObjectKind({ objectType }).emptyLabels?.[key];
  const options = ENUMS[key]?.values;
  const isChoice = typeof value === "string" ? options?.includes(value) : emptyLabel !== undefined;
  if (options !== undefined && isChoice) {
    const select = createElement(
      "select",
      { onchange: () => submit(select.value || null) },
      [...(emptyLabel === undefined ? [] : [""]), ...options].map((option) =>
        createElement("option", { value: option, selected: option === (value ?? "") }, [
          option === "" ? emptyLabel! : getChoiceLabel(option),
        ]),
      ),
    );
    return select;
  }

  // Text that can be left out, like an object's key or link
  if (
    emptyLabel !== undefined &&
    ["key", "link", "match"].includes(key) &&
    (value === null || typeof value === "string")
  ) {
    const input = createElement("input", {
      value: value ?? "",
      placeholder: emptyLabel,
      ...(key === "key" && {
        title: "Objects with the same key on two slides match when the second one has a transition",
      }),
      spellcheck: false,
      autocomplete: "off",
      onchange: () => submit(input.value.trim() || null),
    });
    return input;
  }

  if (emptyLabel !== undefined && (value === null || typeof value === "number")) {
    const input = createElement("input", {
      type: "number",
      step: "any",
      placeholder: emptyLabel,
      ...(key === "value" && { title: "A number to show instead of the text" }),
      value: value === null ? "" : String(key === "value" ? value : Number(value.toFixed(3))),
      onchange: () => {
        // Something that isn't a number yet, like "-", reads as empty, which would clear it
        if (input.validity.badInput) {
          return;
        }
        const newValue =
          input.value === "" || !Number.isFinite(input.valueAsNumber) ? null : input.valueAsNumber;
        if (key !== "value") {
          submit(newValue);
        } else if (newValue !== value) {
          // Any difference in a text's number matters, however small
          onChange(newValue);
        }
      },
    });
    return input;
  }

  if (isGradient(value) || (isColor(value) && getObjectKind({ objectType }).fillKey === key)) {
    return createFillInput(value, getPalette, submit);
  }
  if (isColor(value)) {
    return createColorInput(value, getPalette, submit);
  }

  if (key === "fontWeight" && typeof value === "number" && FONT_WEIGHTS.has(value)) {
    const select = createElement(
      "select",
      { onchange: () => submit(Number(select.value)) },
      [...FONT_WEIGHTS].map(([weight, name]) =>
        createElement("option", { value: String(weight), selected: weight === value }, [
          `${name} (${weight})`,
        ]),
      ),
    );
    return select;
  }

  if (typeof value === "boolean") {
    const input = createElement("input", {
      type: "checkbox",
      checked: value,
      onchange: () => submit(input.checked),
    });
    return input;
  }

  if (typeof value === "number") {
    const input = createElement("input", {
      type: "number",
      step: "any",
      value: String(Number(value.toFixed(3))),
      onchange: () => {
        if (input.value !== "" && Number.isFinite(input.valueAsNumber)) {
          submit(input.valueAsNumber);
        }
      },
    });
    return input;
  }

  if (key === "text") {
    return createTextInput(value, submit);
  }
  if (typeof value === "string") {
    const input = createElement("input", { value, onchange: () => submit(input.value) });
    if (key === "fontFamily") {
      input.setAttribute("list", FONT_LIST_ID);
    }
    return input;
  }
  return null;
}

/** Creates an input for text, which keeps the styles of any parts that have their own. */
function createTextInput(
  value: unknown,
  onChange: (value: unknown) => void,
): HTMLTextAreaElement | null {
  const styledText = getStyledText(value);
  if (styledText === null) {
    return null;
  }
  const text = getString(styledText);
  const textarea = createElement("textarea", {
    value: text,
    title: "Double-click the text on the slide to style parts of it",
    rows: Math.min(8, text.split("\n").length + 1),
    onchange: () =>
      onChange(getTextContent(withPlaceholder(replaceString(styledText, textarea.value)), value)),
    onkeydown: (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        textarea.blur();
      }
    },
  });
  return textarea;
}
