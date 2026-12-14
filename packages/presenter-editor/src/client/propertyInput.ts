import { createElement } from "./dom";
import {
  areEqual,
  ENUMS,
  getColorFromHex,
  getHexString,
  getPlainText,
  getTextContent,
  isColor,
} from "./values";

/**
 * Creates an input for a property's value, or returns null if it's a kind of value that can't be
 * edited. Calls `onChange` once an edit is finished.
 */
export function createPropertyInput(
  key: string,
  value: unknown,
  onChange: (value: unknown) => void,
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
        createElement("option", { value: option, selected: option === value }, [option]),
      ),
    );
    return select;
  }

  if (isColor(value)) {
    const input = createElement("input", {
      type: "color",
      value: getHexString({ ...value, alpha: 1 }),
      onchange: () => submit(getColorFromHex(input.value, value.alpha)),
    });
    return input;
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

  const text = key === "text" ? getPlainText(value) : typeof value === "string" ? value : null;
  if (text === null) {
    return null;
  }
  if (key !== "text") {
    const input = createElement("input", { value: text, onchange: () => submit(input.value) });
    return input;
  }
  const textarea = createElement("textarea", {
    value: text,
    rows: Math.min(8, text.split("\n").length + 1),
    onchange: () => submit(getTextContent(textarea.value, value)),
    onkeydown: (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        textarea.blur();
      }
    },
  });
  return textarea;
}
