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
): HTMLElement | null {
  const submit = (newValue: unknown) => {
    if (!areEqual(newValue, value)) {
      onChange(newValue);
    }
  };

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
