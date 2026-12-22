import { createColorInput, PaletteColor } from "./colorInput";
import { createElement } from "../interface/dom";
import {
  getString,
  getStyledText,
  getTextContent,
  replaceString,
  withPlaceholder,
} from "../text/styledText";
import { areEqual, ENUMS, getChoiceLabel, isColor } from "../values";

/**
 * Properties with a few choices that are written as text, rather than as constants. A custom object
 * can have a property with the same name, so its value has to be one of these.
 */
const TEXT_CHOICES: Record<string, readonly string[]> = {
  layer: ["above", "below"],
  overflow: ["hidden", "visible"],
  toneMapping: ["None", "Neutral", "ACES", "AgX"],
  cameraType: ["Perspective", "Orthographic"],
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
  objectType: string | null = null,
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

  // A 3D scene's shadow floor is optional, text and groups can fit what's in them, and an image's
  // size can come from its file. Each is left empty, as is the number of text that shows its text
  // instead, and a gap that's as long as the dashes.
  const emptyLabel =
    key === "shadowFloorY"
      ? "None"
      : (objectType === "Text" || objectType === "Group") && (key === "width" || key === "height")
        ? "Fit"
        : objectType === "Image" && (key === "width" || key === "height")
          ? "Auto"
          : objectType === "Text" && (key === "value" || key === "maxWidth")
            ? "None"
            : key === "dashGap"
              ? "Same"
              : null;
  if (emptyLabel !== null && (value === null || typeof value === "number")) {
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

  if (key === "key" && (value === null || typeof value === "string")) {
    const input = createElement("input", {
      value: value ?? "",
      placeholder: "None",
      title: "Objects with the same key on two slides match when the second one has a transition",
      spellcheck: false,
      autocomplete: "off",
      onchange: () => submit(input.value.trim() || null),
    });
    return input;
  }

  const options = ENUMS[key]?.values;
  if (options !== undefined && typeof value === "string") {
    const select = createElement(
      "select",
      { onchange: () => submit(select.value) },
      options.map((option) =>
        createElement("option", { value: option, selected: option === value }, [
          getChoiceLabel(option),
        ]),
      ),
    );
    return select;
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
