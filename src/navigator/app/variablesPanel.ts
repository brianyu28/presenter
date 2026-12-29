import { switchButton } from "../../controller/widgets";
import { keepKeyboard } from "../../renderer/browser-canvas/utils/webViews/keepKeyboard";
import { formatNumber } from "../../text/formatNumber";
import { h, icon, replace } from "../../ui/dom";
import { AnyVariable, variableStore } from "../../variables/variableStore";
import type { NavigatorRequest } from "../link";
import type { NavigatorHost } from "./startNavigator";

export interface VariablesPanel {
  readonly element: HTMLElement;
  /** Shows what the variables are now, after they change or the presentation moves. */
  update(): void;
  destroy(): void;
}

/**
 * Controls for the variables that have a name, which the audience doesn't see, or `null` if there
 * aren't any.
 */
export function createVariablesPanel(
  host: NavigatorHost,
  send: (request: NavigatorRequest) => void,
): VariablesPanel | null {
  const controls = [...variableStore.initialValues.keys()].flatMap((variable, index) => {
    if (variable.name === undefined) {
      return [];
    }
    const set = (value: unknown, duration?: number) =>
      send({ kind: "variable", index, value, duration });
    const control = createControl(variable, set);
    return [{ ...control, show: () => control.show(host.variables.getValue(variable)) }];
  });
  if (controls.length === 0) {
    return null;
  }

  const element = h(
    "section",
    { class: "nav-variables", "aria-label": "Variables", hidden: true },
    controls.map((control) => control.element),
    h(
      "button",
      {
        class: "tool",
        type: "button",
        title: "Put every variable back (R)",
        onclick: () => send({ kind: "reset-variables" }),
      },
      icon("reset"),
      "Reset",
    ),
  );
  const update = () => controls.forEach(({ show }) => show());
  update();
  return {
    element,
    update,
    // Arrow keys change slides again after a slider is dragged
    destroy: keepKeyboard(element, { releasesPages: () => false, onRelease: () => {} }).destroy,
  };
}

/** Makes a slider, switch or number for a variable, or only shows what it is. */
function createControl(
  { max, min, name = "", step }: AnyVariable,
  set: (value: unknown, duration?: number) => void,
): { readonly element: HTMLElement; readonly show: (value: unknown) => void } {
  const valueElement = h("span", { class: "variable-value" });
  const showText = (value: unknown) => {
    valueElement.textContent =
      typeof value === "number" ? formatNumber(value, null) : describeValue(value);
  };
  const createInput = (type: "number" | "range") =>
    h("input", {
      type,
      "aria-label": name,
      min: min === undefined ? undefined : String(min),
      max: max === undefined ? undefined : String(max),
      step: String(step ?? "any"),
    });

  const slider = min !== undefined && max !== undefined ? createInput("range") : null;
  const numberInput = createInput("number");
  numberInput.className = "field";
  slider?.addEventListener("input", () => {
    set(slider.valueAsNumber, 0);
    showText(slider.valueAsNumber);
  });
  numberInput.addEventListener("change", () => {
    if (Number.isFinite(numberInput.valueAsNumber)) {
      set(numberInput.valueAsNumber);
    }
    numberInput.blur();
  });

  let current: unknown;
  const toggle = switchButton(false, () => set(!current), { ariaLabel: name });

  const body = h("div", { class: "variable-body" });
  // Putting back one that's there already would take the keyboard from it
  const showControl = (control: HTMLElement, label: HTMLElement | null = null) => {
    if (!body.contains(control)) {
      replace(body, control, label);
    }
  };
  const element = h("div", { class: "variable" }, h("span", { class: "eyebrow" }, name), body);
  return {
    element,
    show: (value) => {
      current = value;
      if (typeof value === "boolean") {
        toggle.setAttribute("aria-checked", String(value));
        showControl(toggle);
        return;
      }
      showText(value);
      if (typeof value !== "number") {
        replace(body, valueElement);
        return;
      }
      const input = slider ?? numberInput;
      showControl(input, slider && valueElement);
      // One that's being used already shows where it's going
      if (!input.matches(":active, :focus")) {
        input.value = String(value);
      }
    },
  };
}

function describeValue(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}
