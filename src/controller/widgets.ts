import { Child, h, icon, replace } from "../ui/dom";
import { ControllerState } from "./ControllerState";

/** An on/off switch, with an optional label before it. */
export function switchButton(
  isOn: boolean,
  onclick: () => void,
  options: {
    readonly label?: string;
    readonly ariaLabel?: string;
    readonly className?: string;
    readonly disabled?: boolean;
  } = {},
): HTMLButtonElement {
  return h(
    "button",
    {
      class: options.className ? `switch ${options.className}` : "switch",
      type: "button",
      role: "switch",
      "aria-checked": String(isOn),
      "aria-label": options.ariaLabel,
      disabled: options.disabled,
      onclick,
    },
    options.label === undefined ? null : h("span", { class: "switch-label" }, options.label),
    h("span", { class: "switch-track" }, h("span", { class: "switch-thumb" })),
  );
}

/** Asks whether to clear responses, with buttons to cancel or clear. */
export function confirmClear(
  question: string,
  onCancel: () => void,
  onClear: () => void,
  disabled: boolean = false,
): Child[] {
  return [
    h("span", { class: "confirm-text" }, question),
    h(
      "div",
      { class: "confirm-buttons" },
      h("button", { class: "action secondary", type: "button", onclick: onCancel }, "Cancel"),
      h("button", { class: "action danger", type: "button", disabled, onclick: onClear }, "Clear"),
    ),
  ];
}

/** Says when sample data shows instead of real responses, with a button to stop it. */
export function sampleDataBanner(state: ControllerState): HTMLElement {
  return h(
    "div",
    { class: "banner sample", role: "status" },
    h("p", null, h("strong", null, "Showing sample data, not real responses")),
    h(
      "button",
      {
        class: "button small",
        type: "button",
        onclick: () => state.command({ action: "sample-data", on: false }),
      },
      "Use real responses",
    ),
  );
}

/** Says that the screen is black, if it is, with a button to show the slides again. */
export function blankBanner(state: ControllerState): HTMLElement | null {
  return state.remote?.blank
    ? h(
        "div",
        { class: "banner blank", role: "status" },
        h("p", null, h("strong", null, "The screen is black")),
        h(
          "button",
          {
            class: "button small",
            type: "button",
            onclick: () => state.command({ action: "blank", on: false }),
          },
          "Show the slide",
        ),
      )
    : null;
}

/** Says that answers are being turned away, if they are. */
export function fullBanner({ presence }: ControllerState): HTMLElement | null {
  return presence?.isFull
    ? h(
        "div",
        { class: "banner warning", role: "status" },
        h(
          "p",
          null,
          h("strong", null, "This presentation can't take more responses. "),
          "To make room, clear some, or raise maxResponses in the presentation.",
        ),
      )
    : null;
}

/** A link in a read-only field that selects it all when focused, with a button to copy it. */
export function copyField(text: string, label: string): HTMLElement {
  const field = h("input", {
    class: "field",
    type: "text",
    readOnly: true,
    value: text,
    spellcheck: false,
    "aria-label": label,
    onfocus: (event: FocusEvent) => (event.target as HTMLInputElement).select(),
  });
  const copy = navigator.clipboard
    ? h(
        "button",
        { class: "icon-button", type: "button", title: "Copy", "aria-label": `Copy ${label}` },
        icon("copy"),
      )
    : null;
  copy?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      replace(copy, icon("check"));
      copy.title = "Copied";
      copy.setAttribute("aria-label", "Copied");
    } catch {
      field.select();
    }
    setTimeout(() => {
      replace(copy, icon("copy"));
      copy.title = "Copy";
      copy.setAttribute("aria-label", `Copy ${label}`);
    }, 2000);
  });
  // Looks after itself, so that updates don't take away the tick
  return h("div", { class: "copy-field", key: `${label} ${text}`, keep: true }, field, copy);
}
