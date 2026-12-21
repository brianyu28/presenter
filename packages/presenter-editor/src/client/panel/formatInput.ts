import type { NumberFormat } from "presenter";

import { createElement } from "../interface/dom";
import {
  changeFormat,
  DEFAULT_CURRENCY,
  FORMAT_PRESETS,
  FormatChanges,
  FormatPreset,
  getFormatPreset,
} from "../text/numberText";
import { areEqual } from "../values";

/** The most decimal places that `Intl.NumberFormat` allows */
const MAX_DECIMALS = 100;

/** What each kind of format does when it doesn't say how many decimal places to show. */
const AUTO_DECIMALS: Readonly<Record<FormatPreset, string>> = {
  number: "as many as the number needs",
  percent: "as many as the number needs",
  currency: "the usual number for the currency",
  compact: "about two digits",
};

/**
 * Creates controls for how a text object writes its number: a kind of format, the currency for
 * one that's money, how many decimal places it has, and text before and after it. A format that's
 * a function can only be changed in code. Calls `onChange` with the new format, or null for none.
 */
export function createFormatInput(
  format: unknown,
  onChange: (format: NumberFormat | null) => void,
): HTMLElement {
  const preset = getFormatPreset(format);
  if (typeof format === "function") {
    const select = createElement(
      "select",
      { title: "This format is a function, so it can only be changed in the code", disabled: true },
      [createElement("option", { selected: true }, ["Custom"])],
    );
    return createElement("div", { className: "format-input" }, [select]);
  }

  const current = (format ?? null) as NumberFormat | null;
  const change = (changes: FormatChanges) => {
    const changed = changeFormat(current, changes);
    if (!areEqual(changed, current)) {
      onChange(changed);
    }
  };
  const part = (label: string, control: HTMLElement) =>
    createElement("label", { className: "format-part" }, [
      createElement("span", {}, [label]),
      control,
    ]);
  const textInput = (key: "prefix" | "suffix", label: string) => {
    const input = createElement("input", {
      value: current?.[key] ?? "",
      ariaLabel: label,
      onchange: () => change({ [key]: input.value }),
    });
    return part(label, input);
  };

  const select = createElement(
    "select",
    {
      ariaLabel: "Kind of number",
      onchange: () => change({ preset: select.value as FormatPreset }),
    },
    [
      // Other kinds of formats, like units, can be replaced here but only chosen in code
      typeof preset === "object" &&
        createElement("option", { selected: true, disabled: true }, [preset.name]),
      ...FORMAT_PRESETS.map(({ name, preset: choice }) =>
        createElement("option", { value: choice, selected: choice === preset }, [name]),
      ),
    ],
  );
  const currency = createElement("input", {
    value: current?.currency ?? DEFAULT_CURRENCY,
    ariaLabel: "Currency",
    title: "A currency code, like USD or EUR",
    maxLength: 3,
    onchange: () => {
      const code = currency.value.trim().toUpperCase();
      if (isCurrency(code)) {
        change({ currency: code });
      } else {
        currency.value = current?.currency ?? DEFAULT_CURRENCY;
      }
    },
  });
  const decimals = createElement("input", {
    type: "number",
    min: "0",
    max: String(MAX_DECIMALS),
    step: "1",
    placeholder: "Auto",
    ariaLabel: "Decimals",
    title: `The most decimal places to show${typeof preset === "string" ? `. If this is empty, it’s ${AUTO_DECIMALS[preset]}.` : ""}`,
    value:
      current?.maximumFractionDigits === undefined ? "" : String(current.maximumFractionDigits),
    onchange: () => {
      if (decimals.validity.badInput) {
        return;
      }
      const places = decimals.value === "" ? undefined : Math.round(decimals.valueAsNumber);
      if (places === undefined || (places >= 0 && places <= MAX_DECIMALS)) {
        change({ maximumFractionDigits: places });
      }
    },
  });
  return createElement("div", { className: "format-input" }, [
    select,
    preset === "currency" ? currency : createElement("span"),
    part("Decimals", decimals),
    createElement("span"),
    textInput("prefix", "Prefix"),
    textInput("suffix", "Suffix"),
  ]);
}

/** Whether a code is a currency that numbers can be written in, like USD. */
function isCurrency(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) {
    return false;
  }
  try {
    new Intl.NumberFormat("en-US", { style: "currency", currency: code });
    return true;
  } catch {
    return false;
  }
}
