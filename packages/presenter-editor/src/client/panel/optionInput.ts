import { ComponentOption, ListItemType, ListValue, TransitionValue } from "../../shared/protocol";
import { createColorInput, PaletteColor } from "./colorInput";
import { createElement } from "../interface/dom";
import { getString, getStyledText, isPlain } from "../text/styledText";
import { isColor } from "../values";

/**
 * Creates an input for a component's option, or returns null if it can only be changed in code.
 * An option that isn't set shows its default value as a placeholder.
 */
export function createOptionInput(
  { defaultText, name, text, type, value }: ComponentOption,
  onChange: (value: ComponentOption["value"]) => void,
  getPalette: () => PaletteColor[] = () => [],
  isPresentation = false,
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
      return createColorInput(isColor(value) ? value : null, getPalette, onChange);
    }
    case "string":
    case "text": {
      const styledText = getStyledText(value ?? "");
      if (styledText === null || !isPlain(styledText)) {
        return null;
      }
      const plainText = getString(styledText);
      const lineCount = plainText.split("\n").length;
      const textarea = createElement("textarea", {
        value: plainText,
        placeholder,
        rows: name === "notes" ? 12 : Math.min(12, lineCount),
        onchange: () => onChange(textarea.value),
        onkeydown: (event) => {
          // Text on one line, like a title, is done with Enter, and Shift-Enter adds a line
          const isOneLine = name !== "notes" && !textarea.value.includes("\n");
          const isDone = isOneLine
            ? !event.shiftKey && !event.altKey
            : event.metaKey || event.ctrlKey;
          if (event.key === "Enter" && isDone) {
            event.preventDefault();
            textarea.blur();
          }
        },
      });
      return textarea;
    }
    case "list":
      return isCalculated ? null : createListInput(value as ListValue | null, type.item, onChange);
    case "transition":
      return createTransitionInput(
        value as TransitionValue | null,
        isCalculated ? "Calculated" : isPresentation ? null : "Same as presentation",
        onChange,
      );
    case "other":
      return null;
  }
}

/** Creates a choice of transitions, and a field for how long one takes. */
function createTransitionInput(
  value: TransitionValue | null,
  /** What to call it when the code doesn't say, or null if that's the same as not having one */
  unsetLabel: string | null,
  onChange: (value: TransitionValue | null) => void,
): HTMLElement {
  const choice = value === null ? (unsetLabel === null ? "none" : "unset") : (value.type ?? "none");
  const createChoice = (name: string, label: string) =>
    createElement("option", { value: name, selected: name === choice }, [label]);
  const select = createElement(
    "select",
    {
      onchange: () =>
        onChange(
          select.value === "unset" || (select.value === "none" && unsetLabel === null)
            ? null
            : { type: select.value === "Match" ? "Match" : null, duration: null },
        ),
    },
    [
      unsetLabel !== null && createChoice("unset", unsetLabel),
      createChoice("none", "None"),
      createChoice("Match", "Match"),
    ],
  );
  const input = createElement("input", {
    type: "number",
    min: "0",
    step: "100",
    placeholder: "1000",
    title: "How long it takes, in milliseconds",
    ariaLabel: "Transition duration",
    value: value?.duration == null ? "" : String(value.duration),
    onchange: () => {
      if (!input.validity.badInput) {
        const duration = input.value === "" ? null : Math.max(0, input.valueAsNumber);
        onChange({ type: "Match", duration });
      }
    },
  });
  return createElement("div", { className: "transition-input" }, [
    select,
    choice === "Match" && input,
    choice === "Match" && "ms",
  ]);
}

/** Creates a table for editing a list, with a row for each item and a column for each field. */
function createListInput(
  value: ListValue | null,
  item: ListItemType,
  onChange: (value: ListValue) => void,
): HTMLElement {
  const fields = item.kind === "record" ? item.fields : [{ name: "", kind: item.kind }];
  const rows: ListValue = [...(value ?? [])];
  const getField = (row: ListValue[number], name: string) =>
    typeof row === "object" ? row[name] : row;
  const setField = (index: number, name: string, field: string | number | boolean | undefined) => {
    if (item.kind !== "record") {
      rows[index] = field ?? getEmptyValue(item.kind);
    } else {
      const { [name]: _, ...others } = rows[index] as Record<string, string | number | boolean>;
      rows[index] = field === undefined ? others : { ...others, [name]: field };
    }
    onChange(rows);
  };

  const createCell = (
    row: ListValue[number],
    index: number,
    { kind, name }: (typeof fields)[0],
  ) => {
    const field = getField(row, name);
    if (kind === "boolean") {
      return createElement("td", {}, [
        createElement("input", {
          type: "checkbox",
          checked: field === true,
          ariaLabel: name,
          onchange: (event) => setField(index, name, (event.target as HTMLInputElement).checked),
        }),
      ]);
    }
    const input = createElement("input", {
      type: kind === "number" ? "number" : "text",
      step: "any",
      value: field === undefined ? "" : String(field),
      ariaLabel: name || `Item ${index + 1}`,
      onchange: () => {
        if (input.value === "" && item.kind === "record") {
          setField(index, name, undefined);
        } else if (kind === "string") {
          setField(index, name, input.value);
        } else if (Number.isFinite(input.valueAsNumber)) {
          setField(index, name, input.valueAsNumber);
        }
      },
      onkeydown: (event) => {
        if (event.key === "Enter") {
          input.blur();
        }
      },
    });
    return createElement("td", {}, [input]);
  };

  return createElement("table", { className: "list-input" }, [
    item.kind === "record" &&
      createElement("thead", {}, [
        createElement("tr", {}, [
          ...fields.map(({ name }) => createElement("th", { title: name }, [name])),
          createElement("th"),
        ]),
      ]),
    createElement("tbody", {}, [
      ...rows.map((row, index) =>
        createElement("tr", {}, [
          ...fields.map((field) => createCell(row, index, field)),
          createElement("td", {}, [
            createElement(
              "button",
              {
                className: "remove-row",
                title: "Remove",
                onclick: () => {
                  rows.splice(index, 1);
                  onChange(rows);
                },
              },
              ["×"],
            ),
          ]),
        ]),
      ),
      createElement("tr", {}, [
        createElement("td", { colSpan: fields.length + 1 }, [
          createElement(
            "button",
            {
              className: "add-row",
              onclick: () => {
                // A new row starts as a copy of the last one, which is often close to what's next
                const last = rows.at(-1);
                rows.push(
                  last ??
                    (item.kind === "record"
                      ? Object.fromEntries(
                          item.fields.map(({ kind, name }) => [name, getEmptyValue(kind)]),
                        )
                      : getEmptyValue(item.kind)),
                );
                onChange(rows);
              },
            },
            ["+ Add"],
          ),
        ]),
      ]),
    ]),
  ]);
}

function getEmptyValue(kind: "string" | "number" | "boolean"): string | number | boolean {
  return kind === "string" ? "" : kind === "number" ? 0 : false;
}

function getDefaultLabel(defaultText: string | null): string {
  return defaultText === null || ["null", "undefined"].includes(defaultText)
    ? ""
    : defaultText.replace(/^(["'])(.*)\1$/, "$2");
}
