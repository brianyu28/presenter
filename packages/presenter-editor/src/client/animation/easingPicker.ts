import { createElement } from "../interface/dom";
import { addMenu } from "../interface/menu";

/** Presenter.js's easings, worked out the same way so that they can be drawn. */
const CURVES: Record<string, (time: number) => number> = {
  LINEAR: (t) => t,
  CUBIC: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  CUBIC_IN: (t) => t ** 3,
  CUBIC_OUT: (t) => 1 - (1 - t) ** 3,
  BACK_IN_OUT: (t) => {
    const overshoot = 0.8;
    const s = t * 2;
    return s < 1
      ? (s * s * ((overshoot + 1) * s - overshoot)) / 2
      : ((s - 2) * (s - 2) * ((overshoot + 1) * (s - 2) + overshoot) + 2) / 2;
  },
};

const SAMPLE_COUNT = 40;

/** Draws how an easing changes over time, from the bottom left to the top right. */
function createCurve(member: string | null, size: { width: number; height: number }): SVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  const { height, width } = size;
  // Leaves room for easings that go past the start or end
  const padding = height * 0.22;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.classList.add("curve");
  const curve = member === null ? null : CURVES[member];
  const path = document.createElementNS(namespace, "path");
  const points = Array.from({ length: SAMPLE_COUNT + 1 }, (_, index) => {
    const time = index / SAMPLE_COUNT;
    const value = curve ? curve(time) : time;
    return `${(time * width).toFixed(1)},${(height - padding - value * (height - 2 * padding)).toFixed(1)}`;
  });
  path.setAttribute("d", `M${points.join("L")}`);
  if (curve === null) {
    path.setAttribute("stroke-dasharray", "3 3");
  }
  const baseline = document.createElementNS(namespace, "path");
  baseline.setAttribute("d", `M0,${height - padding}H${width}M0,${padding}H${width}`);
  baseline.classList.add("curve-guide");
  svg.append(baseline, path);
  return svg;
}

/** Returns a CSS easing that matches one of Presenter.js's, for previewing it. */
function getCssEasing(member: string): string {
  const curve = CURVES[member] ?? CURVES["LINEAR"]!;
  const values = Array.from({ length: SAMPLE_COUNT + 1 }, (_, index) =>
    curve(index / SAMPLE_COUNT).toFixed(4),
  );
  return `linear(${values.join(", ")})`;
}

/**
 * Creates a button that shows an animation's easing, which opens a menu of the others with a
 * picture of each one and a preview of how it moves.
 */
export function createEasingPicker(
  choices: readonly { readonly member: string; readonly name: string }[],
  current: string | null,
  onChoose: (member: string) => void,
): HTMLElement {
  const name = choices.find(({ member }) => member === current)?.name ?? "Custom";
  const button = createElement("button", { className: "easing-button", type: "button" }, [
    createCurve(current, { width: 28, height: 18 }),
    name,
  ]);
  const menu = createElement("div", { className: "easing-menu" });
  addMenu(button, menu, () =>
    menu.replaceChildren(
      ...choices.map(({ member, name: choiceName }) => {
        const dot = createElement("span", { className: "easing-dot" });
        dot.style.setProperty("--easing", getCssEasing(member));
        return createElement(
          "button",
          {
            className: "easing-choice",
            type: "button",
            ariaPressed: String(member === current),
            onclick: () => {
              menu.hidePopover();
              if (member !== current) {
                onChoose(member);
              }
            },
          },
          [
            createCurve(member, { width: 56, height: 34 }),
            createElement("span", {}, [
              choiceName,
              createElement("span", { className: "easing-track" }, [dot]),
            ]),
          ],
        );
      }),
    ),
  );
  return createElement("span", { className: "easing-field" }, [button, menu]);
}
