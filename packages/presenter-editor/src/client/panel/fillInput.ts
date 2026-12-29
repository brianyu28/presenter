import type { Color, Fill, LinearGradient } from "presenter";

import { createElement } from "../interface/dom";
import { isColor } from "../values";
import { createColorInput, PaletteColor } from "./colorInput";
import { createIconButton } from "./panelParts";

/**
 * Creates controls for what fills an object: its color, or the colors and angle of a gradient. A
 * color becomes a gradient once there's another one, and a gradient with one color left is a color.
 */
export function createFillInput(
  fill: Fill,
  getPalette: () => PaletteColor[],
  onChange: (fill: Fill) => void,
): HTMLElement {
  const gradient: LinearGradient = isColor(fill) ? { angle: 0, colors: [fill], stops: null } : fill;
  const { angle, colors, stops } = gradient;

  const addButton = createElement(
    "button",
    {
      title: isColor(fill) ? "Turn this into a gradient" : "Add another color to the gradient",
      // The colors are spaced out evenly again, since there's no telling where a new one should be
      onclick: () =>
        onChange({ angle, colors: [...colors, getNextColor(colors.at(-1)!)], stops: null }),
    },
    ["Add color"],
  );
  const rows = colors.map((color, index) => {
    const isOther = (_: unknown, i: number) => i !== index;
    const changeColor = (newColor: Color) =>
      onChange(isColor(fill) ? newColor : { ...gradient, colors: colors.with(index, newColor) });
    const remove = () => {
      const [only, ...others] = colors.filter(isOther);
      onChange(
        others.length === 0
          ? only!
          : { angle, colors: [only!, ...others], stops: stops?.filter(isOther) ?? null },
      );
    };
    return createElement("div", { className: "fill-color" }, [
      createColorInput(color, getPalette, changeColor),
      isColor(fill)
        ? addButton
        : createIconButton({ icon: "close", title: "Remove this color", onClick: remove }),
    ]);
  });

  const angleInput = createElement("input", {
    type: "number",
    step: "any",
    ariaLabel: "Angle",
    title: "Clockwise, where 0 goes to the right and 90 goes down",
    value: String(Number(angle.toFixed(3))),
    onchange: () => {
      if (Number.isFinite(angleInput.valueAsNumber) && angleInput.valueAsNumber !== angle) {
        onChange({ ...gradient, angle: angleInput.valueAsNumber });
      }
    },
  });
  return createElement("div", { className: "fill-input" }, [
    ...rows,
    !isColor(fill) &&
      createElement("div", { className: "fill-color" }, [
        createElement("label", { className: "fill-angle" }, ["Angle", angleInput]),
        addButton,
      ]),
  ]);
}

/** Returns a color for the end of a gradient, which can be told apart from the one before it. */
function getNextColor({ alpha, blue, green, red }: Color): Color {
  const target = red + green + blue > (255 * 3) / 2 ? 0 : 255;
  const mix = (channel: number) => Math.round((channel + target) / 2);
  return { red: mix(red), green: mix(green), blue: mix(blue), alpha: alpha || 1 };
}
