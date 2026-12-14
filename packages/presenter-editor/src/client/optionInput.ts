import { ComponentOption } from "../shared/protocol";
import { createElement } from "./dom";
import { getColorFromHex, getHexString, getPlainText, isColor } from "./values";

export type OptionValue = Parameters<Parameters<typeof createOptionInput>[1]>[0];

/**
 * Creates an input for a component's option, or returns null if it can only be changed in code.
 * An option that isn't set shows its default value as a placeholder.
 */
export function createOptionInput(
  { defaultText, name, text, type, value }: ComponentOption,
  onChange: (value: ComponentOption["value"]) => void,
): HTMLElement | null {
  const isCalculated = text !== null && value === null;
  const placeholder = isCalculated ? "Calculated" : getDefaultLabel(defaultText);

  switch (type.kind) {
    case "boolean": {
      const input = createElement("input", {
        type: "checkbox",
        checked: value === null ? defaultText === "true" : value === true,
        indeterminate: isCalculated,
        onchange: () => onChange(input.checked),
      });
      return input;
    }
    case "number": {
      const input = createElement("input", {
        type: "number",
        step: "any",
        placeholder,
        value: typeof value === "number" ? String(value) : "",
        onchange: () => {
          if (input.value !== "" && Number.isFinite(input.valueAsNumber)) {
            onChange(input.valueAsNumber);
          }
        },
      });
      return input;
    }
    case "choice": {
      const select = createElement(
        "select",
        { onchange: () => onChange(type.choices[Number(select.value)]?.value ?? null) },
        [
          value === null &&
            createElement("option", { value: "", selected: true, disabled: true }, [
              placeholder || "Default",
            ]),
          ...type.choices.map((choice, index) =>
            createElement(
              "option",
              { value: String(index), selected: value !== null && choice.value === value },
              [String(choice.value)],
            ),
          ),
        ],
      );
      return select;
    }
    case "color": {
      const color = isColor(value) ? value : null;
      const input = createElement("input", {
        type: "color",
        value: color === null ? "#000000" : getHexString({ ...color, alpha: 1 }),
        onchange: () => onChange(getColorFromHex(input.value, color?.alpha ?? 1)),
      });
      input.classList.toggle("unset", color === null);
      return input;
    }
    case "string":
    case "text": {
      const plainText = value === null ? "" : getPlainText(value);
      if (plainText === null) {
        return null;
      }
      const lineCount = plainText.split("\n").length;
      const textarea = createElement("textarea", {
        value: plainText,
        placeholder,
        rows: name === "notes" ? 12 : Math.min(12, lineCount),
        onchange: () => onChange(textarea.value),
        onkeydown: (event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            textarea.blur();
          }
        },
      });
      return textarea;
    }
    case "other":
      return null;
  }
}

function getDefaultLabel(defaultText: string | null): string {
  return defaultText === null || ["null", "undefined"].includes(defaultText)
    ? ""
    : defaultText.replace(/^(["'])(.*)\1$/, "$2");
}
