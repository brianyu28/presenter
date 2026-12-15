import type { SiteInfo } from "../../shared/protocol";
import { api } from "../api";
import { createElement } from "../interface/dom";
import { createIcon, IconName } from "../interface/icons";

/** Something that can be done to what the panel is about. */
interface PanelAction {
  readonly title: string;
  readonly onClick: () => void;
  readonly isEnabled?: boolean;
}

export interface IconAction extends PanelAction {
  readonly icon: IconName;
}

interface LabeledAction extends PanelAction {
  readonly label: string;
}

/** Shows the name of what's selected, with buttons for what can be done with it. */
export function createTitle(title: string, actions: IconAction[]): HTMLElement {
  return createElement("div", { className: "panel-title" }, [
    createElement("h2", {}, [title]),
    createElement("div", { className: "actions" }, actions.map(createIconButton)),
  ]);
}

export function createIconButton({
  icon,
  isEnabled = true,
  onClick,
  title,
}: IconAction): HTMLButtonElement {
  return createElement(
    "button",
    {
      className: "icon-button",
      title,
      ariaLabel: title,
      disabled: !isEnabled,
      onclick: onClick,
    },
    [createIcon(icon)],
  );
}

export function createActions(actions: LabeledAction[]): HTMLElement {
  return createElement(
    "div",
    { className: "actions" },
    actions.map(({ isEnabled = true, label, onClick, title }) =>
      createElement("button", { title, disabled: !isEnabled, onclick: onClick }, [label]),
    ),
  );
}

/** Creates a button that opens some code, which shows where it is. */
export function createLocationButton(info: SiteInfo): HTMLElement {
  return createElement(
    "button",
    {
      className: "location",
      title: "Open in code editor",
      onclick: () => void api.openInEditor(info),
    },
    [`${info.displayPath}:${info.line}`],
  );
}

/** Creates a button that shows the code for a value, and opens it. */
export function createCodeHint(text: string, info: SiteInfo | undefined): HTMLElement {
  return createElement(
    "button",
    {
      className: "hint",
      title: `${text}\n\nOpen in code editor`,
      onclick: () => info && void api.openInEditor(info),
    },
    [text],
  );
}
