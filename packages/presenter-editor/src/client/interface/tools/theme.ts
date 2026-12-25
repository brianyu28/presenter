import type { Color } from "presenter";

import { ThemeGroup, ThemeValue } from "../../../shared/protocol";
import { createColorInput, PaletteColor } from "../../panel/colorInput";
import { createElement, isEnter } from "../dom";
import { createIcon } from "../icons";
import { createLoadingContents } from "./loading";

interface ThemeProps {
  readonly getTheme: () => Promise<ThemeGroup[]>;
  readonly getPalette: () => PaletteColor[];
  readonly canEditLibraries: boolean;
  readonly onChange: (group: ThemeGroup, value: ThemeValue, text: string) => Promise<boolean>;
  /** Starts a prompt to make a theme, or is null if there's no agent to ask */
  readonly onAsk: (() => void) | null;
}

/** Shows the colors and fonts that the presentation keeps together, to change them in one place. */
export function createThemeContents(props: ThemeProps): HTMLElement {
  const contents = createLoadingContents(async (container) => {
    const groups = await props.getTheme();
    container.replaceChildren(...createThemeGroups(groups, props, () => refresh()));
  });
  const refresh = async () => {
    const groups = await props.getTheme();
    contents.replaceChildren(...createThemeGroups(groups, props, () => refresh()));
  };
  contents.classList.add("theme-menu");
  return contents;
}

function createThemeGroups(
  groups: ThemeGroup[],
  props: ThemeProps,
  refresh: () => Promise<void>,
): HTMLElement[] {
  if (groups.length === 0) {
    return [
      createElement("div", { className: "empty-state" }, [
        createIcon("theme"),
        createElement("p", {}, ["This presentation doesn’t have a theme yet."]),
        createElement("small", {}, [
          "Presentations can define a set of standard colors and fonts.",
        ]),
        props.onAsk !== null &&
          createElement("button", { onclick: props.onAsk }, ["Ask for a theme"]),
      ]),
    ];
  }
  // The presentation's own theme comes first
  const sorted = groups.toSorted((a, b) => Number(a.isLibrary) - Number(b.isLibrary));
  return sorted.map((group) => {
    const canEdit = group.isEditable && (!group.isLibrary || props.canEditLibraries);
    const colors = group.values.filter(({ color }) => color !== null);
    const fonts = group.values.filter(({ font }) => font !== null);
    const change = async (value: ThemeValue, text: string) => {
      if (await props.onChange(group, value, text)) {
        await refresh();
      }
    };
    return createElement("section", { className: "theme-group" }, [
      createElement("h3", {}, [
        group.name || "Colors",
        createElement("small", { title: group.file }, [group.displayPath]),
      ]),
      group.isLibrary &&
        createElement("p", { className: "hint-text" }, [
          canEdit
            ? "This is in a library, so other presentations that use it change too."
            : "This is in shared code. Choose “Edit shared code” to change it.",
        ]),
      createElement(
        "div",
        { className: "theme-colors" },
        colors.map((value) => createThemeColor(value, canEdit, props.getPalette, change)),
      ),
      fonts.length > 0 &&
        createElement(
          "div",
          { className: "theme-fonts" },
          fonts.map((value) => createThemeFont(value, canEdit, change)),
        ),
    ]);
  });
}

function createThemeColor(
  value: ThemeValue,
  canEdit: boolean,
  getPalette: () => PaletteColor[],
  onChange: (value: ThemeValue, text: string) => Promise<void>,
): HTMLElement {
  const input = createColorInput(value.color as Color, getPalette, (color) => {
    void onChange(value, getColorCode(color, value.code));
  });
  input.querySelectorAll("button, input").forEach((element) => {
    (element as HTMLButtonElement).disabled = !canEdit;
  });
  return createElement("div", { className: "theme-row", title: value.path.join(".") }, [
    createElement("span", { className: "theme-name" }, [getName(value.path)]),
    input,
  ]);
}

function createThemeFont(
  value: ThemeValue,
  canEdit: boolean,
  onChange: (value: ThemeValue, text: string) => Promise<void>,
): HTMLElement {
  const input = createElement("input", {
    value: value.font ?? "",
    disabled: !canEdit,
    spellcheck: false,
    onchange: () => void onChange(value, JSON.stringify(input.value)),
    onkeydown: (event) => {
      if (isEnter(event)) {
        input.blur();
      }
    },
  });
  input.style.fontFamily = value.font ?? "";
  return createElement("label", { className: "theme-row", title: value.path.join(".") }, [
    createElement("span", { className: "theme-name" }, [getName(value.path)]),
    input,
  ]);
}

/** Writes "PRIMARY" in "Color.PRIMARY" as "Primary". */
function getName(path: string[]): string {
  const name = path.at(-1) ?? "";
  return name
    .toLowerCase()
    .split("_")
    .join(" ")
    .replace(/^./, (letter) => letter.toUpperCase());
}

/** Writes a color the way that the code already did, as numbers or as hex. */
function getColorCode({ alpha, blue, green, red }: Color, previous: string): string {
  const round = (channel: number) => Math.round(channel);
  if (/Color\(\s*["']/.test(previous)) {
    const hex = [red, green, blue, ...(alpha < 1 ? [Math.round(alpha * 255)] : [])]
      .map((channel) => round(channel).toString(16).padStart(2, "0"))
      .join("");
    return `Color("#${hex}")`;
  }
  const channels = [red, green, blue].map(round);
  return `Color(${[...channels, ...(alpha < 1 ? [Math.round(alpha * 100) / 100] : [])].join(", ")})`;
}

// Images
