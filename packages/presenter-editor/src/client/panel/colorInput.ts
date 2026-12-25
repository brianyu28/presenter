import type { Color } from "presenter";

import { createElement } from "../interface/dom";
import { addMenu } from "../interface/menu";
import { getColorFromHex, getHexString } from "../values";

/** A color that the presentation uses, with how often it's used. */
export interface PaletteColor {
  readonly color: Color;
  readonly count: number;
}

const MAX_PALETTE_SIZE = 24;

/** Returns the colors that objects use the most, most used first. */
export function getPalette(colors: Iterable<Color>): PaletteColor[] {
  const counts = new Map<string, PaletteColor>();
  for (const color of colors) {
    const hex = getHexString(color);
    const entry = counts.get(hex);
    counts.set(hex, { color, count: (entry?.count ?? 0) + 1 });
  }
  return [...counts.values()]
    .filter(({ color }) => color.alpha > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_PALETTE_SIZE);
}

/**
 * Creates a button that shows a color, which opens a menu to choose another one: one that the
 * presentation already uses, or any other, straight away.
 */
export function createColorInput(
  value: Color | null,
  getColors: () => PaletteColor[],
  onChange: (color: Color) => void,
): HTMLElement {
  const swatch = createElement("span", { className: "swatch" });
  const text = createElement("span", { className: "color-text" });
  const button = createElement("button", { className: "color-button", type: "button" }, [
    swatch,
    text,
  ]);
  let current = value;
  const show = (color: Color | null) => {
    swatch.style.setProperty("--color", color === null ? "transparent" : getCss(color));
    swatch.classList.toggle("empty", color === null);
    text.textContent = color === null ? "Default" : getName(color);
  };
  show(value);

  const choose = (color: Color) => {
    current = color;
    show(color);
    onChange(color);
  };
  const menu = createElement("div", { className: "color-menu" });
  addMenu(button, menu, () => {
    const colors = getColors();
    const picker = createColorPicker(current ?? BLACK, show, choose);
    menu.replaceChildren(
      ...(colors.length === 0
        ? []
        : [
            createElement("h3", {}, ["In this presentation"]),
            createElement(
              "div",
              { className: "swatches" },
              colors.map(({ color, count }) => {
                const option = createElement("button", {
                  className: "swatch",
                  type: "button",
                  title: `${getName(color)}, used ${count === 1 ? "once" : `${count} times`}`,
                  ariaLabel: getName(color),
                  ariaPressed: String(
                    current !== null && getHexString(current) === getHexString(color),
                  ),
                  onclick: () => {
                    choose(color);
                    menu.hidePopover();
                  },
                });
                option.style.setProperty("--color", getCss(color));
                return option;
              }),
            ),
          ]),
      picker,
    );
  });
  return createElement("span", { className: "color-field" }, [button, menu]);
}

const BLACK: Color = { red: 0, green: 0, blue: 0, alpha: 1 };

function getCss({ alpha, blue, green, red }: Color): string {
  return `rgb(${red} ${green} ${blue} / ${alpha})`;
}

function getName(color: Color): string {
  const hex = getHexString({ ...color, alpha: 1 }).toUpperCase();
  return color.alpha === 1 ? hex : `${hex} ${Math.round(color.alpha * 100)}%`;
}

/**
 * Creates a picker for any color, with a square for its saturation and brightness and a slider for
 * its hue. Colors are only chosen once dragging stops, since each one changes the code.
 */
function createColorPicker(
  initial: Color,
  onPreview: (color: Color) => void,
  onChoose: (color: Color) => void,
): HTMLElement {
  let hsv = getHsv(initial);
  let alpha = initial.alpha;
  const getColor = (): Color => ({ ...getRgb(hsv), alpha });
  /** Makes a color that's being picked visible, since choosing one that can't be seen does nothing. */
  const showColor = () => {
    alpha = alpha === 0 ? 1 : alpha;
  };

  const thumb = createElement("span", { className: "picker-thumb" });
  const area = createElement("div", { className: "picker-area" }, [thumb]);
  const hue = createElement("input", {
    type: "range",
    className: "picker-hue",
    ariaLabel: "Hue",
    min: "0",
    max: "360",
    oninput: () => {
      hsv = { ...hsv, hue: hue.valueAsNumber };
      showColor();
      update(true);
    },
    onchange: () => onChoose(getColor()),
  });
  const hexInput = createElement("input", {
    ariaLabel: "Hex color",
    spellcheck: false,
    onchange: () => {
      const typed = hexInput.value.trim().replace(/^#/, "");
      // Short colors like #f80 have each digit twice
      const digits = /^[0-9a-f]{3,4}$/i.test(typed) ? typed.replace(/./g, "$&$&") : typed;
      const hex = `#${digits}`;
      if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) {
        const color = getColorFromHex(hex, 1);
        hsv = getHsv(color);
        if (hex.length === 9) {
          alpha = parseInt(hex.slice(7), 16) / 255;
        } else {
          showColor();
        }
        update(false);
        onChoose(getColor());
      }
    },
  });
  const opacity = createElement("input", {
    type: "range",
    ariaLabel: "Opacity",
    min: "0",
    max: "100",
    oninput: () => {
      alpha = opacity.valueAsNumber / 100;
      update(true);
    },
    onchange: () => onChoose(getColor()),
  });

  const update = (isPreview: boolean) => {
    const color = getColor();
    area.style.setProperty("--hue", String(hsv.hue));
    thumb.style.left = `${hsv.saturation * 100}%`;
    thumb.style.top = `${(1 - hsv.value) * 100}%`;
    thumb.style.setProperty("--color", getCss({ ...color, alpha: 1 }));
    hue.value = String(Math.round(hsv.hue));
    opacity.value = String(Math.round(alpha * 100));
    opacity.style.setProperty("--color", getCss({ ...color, alpha: 1 }));
    if (document.activeElement !== hexInput) {
      hexInput.value = getHexString(color);
    }
    if (isPreview) {
      onPreview(color);
    }
  };

  area.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    area.setPointerCapture(event.pointerId);
    const move = ({ clientX, clientY }: PointerEvent) => {
      const { height, left, top, width } = area.getBoundingClientRect();
      const clamp = (value: number) => Math.max(0, Math.min(1, value));
      hsv = {
        ...hsv,
        saturation: clamp((clientX - left) / width),
        value: 1 - clamp((clientY - top) / height),
      };
      showColor();
      update(true);
    };
    const finish = () => {
      area.removeEventListener("pointermove", move);
      area.removeEventListener("pointerup", finish);
      area.removeEventListener("pointercancel", finish);
      onChoose(getColor());
    };
    move(event);
    area.addEventListener("pointermove", move);
    area.addEventListener("pointerup", finish);
    area.addEventListener("pointercancel", finish);
  });
  update(false);

  return createElement("div", { className: "color-picker" }, [
    area,
    hue,
    createElement("div", { className: "picker-row" }, [
      hexInput,
      createElement("label", { className: "color-opacity" }, ["Opacity", opacity]),
    ]),
  ]);
}

interface Hsv {
  /** From 0 to 360 */
  readonly hue: number;
  /** From 0 to 1 */
  readonly saturation: number;
  readonly value: number;
}

function getHsv({ blue, green, red }: Color): Hsv {
  const [r, g, b] = [red / 255, green / 255, blue / 255];
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  const hue =
    range === 0
      ? 0
      : max === r
        ? ((g - b) / range + 6) % 6
        : max === g
          ? (b - r) / range + 2
          : (r - g) / range + 4;
  return { hue: hue * 60, saturation: max === 0 ? 0 : range / max, value: max };
}

function getRgb({ hue, saturation, value }: Hsv): Omit<Color, "alpha"> {
  const channel = (offset: number) => {
    const k = (offset + hue / 60) % 6;
    return Math.round(255 * (value - value * saturation * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return { red: channel(5), green: channel(3), blue: channel(1) };
}
