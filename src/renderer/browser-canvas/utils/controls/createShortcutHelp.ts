import { variableStore } from "../../../../variables/variableStore";
import { CONTROLS_ATTRIBUTE } from "./createControlStrip";

export interface ShortcutHelp {
  readonly isShown: boolean;
  toggle(): void;
  hide(): void;
  destroy(): void;
}

interface Options {
  readonly hasNavigator: boolean;
  readonly isLive: () => boolean;
  /** The deck's own shortcuts, which Alt and a key jump to. */
  readonly shortcutKeys: readonly string[];
}

const STYLES = `
.presenter-help {
  position: absolute;
  inset: 0;
  z-index: 11;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.5);
  font: 15px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.presenter-help-panel {
  width: min(520px, 100%);
  max-height: 100%;
  overflow-y: auto;
  padding: 20px 24px;
  border-radius: 10px;
  background: #fff;
  color: #18181c;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.3);
}
.presenter-help h2 {
  margin: 0 0 12px;
  font-size: 18px;
}
.presenter-help h3 {
  margin: 16px 0 6px;
  color: #65656e;
  font-size: 13px;
}
.presenter-help dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 6px 16px;
  margin: 0;
}
.presenter-help dd {
  margin: 0;
}
.presenter-help kbd {
  display: inline-block;
  min-width: 1.6em;
  padding: 1px 6px;
  border: 1px solid #d4d4d8;
  border-bottom-width: 2px;
  border-radius: 5px;
  background: #f5f5f3;
  font: 600 13px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
  text-align: center;
}
@media (prefers-color-scheme: dark) {
  .presenter-help-panel { background: #1b1b20; color: #f0f0f3; }
  .presenter-help h3 { color: #a3a3ad; }
  .presenter-help kbd { border-color: #3a3a44; background: #24242b; }
}
`;

/** A list of the deck's keyboard shortcuts, shown over the slides with `?`. */
export function createShortcutHelp(container: HTMLElement, options: Options): ShortcutHelp {
  const doc = container.ownerDocument;
  let element: HTMLElement | null = null;

  const close = () => {
    element?.remove();
    element = null;
  };

  const open = () => {
    const keys = (...names: string[]) => names.map((name) => `<kbd>${name}</kbd>`).join(" ");
    const rows: [string, string][] = [
      [`${keys("→")}, ${keys("Space")} or ${keys("Page Down")}`, "Next"],
      [`${keys("←")} or ${keys("Page Up")}`, "Previous"],
      [`${keys("Shift")} ${keys("→")} / ${keys("←")}`, "Next or previous slide, skipping builds"],
      [`${keys("g")} 12 ${keys("Enter")}`, "Go to slide 12"],
      [`${keys("Alt")} ${keys("S")} / ${keys("E")}`, "First or last slide"],
      [`${keys("Alt")} ${keys("C")}`, "Start of this slide"],
      [`${keys("Alt")} ${keys("B")}`, "Back to where you jumped from"],
      [`${keys("B")} or ${keys(".")}`, "Black screen, or back to the slide"],
      [keys("F"), "Full screen"],
    ];
    if (options.hasNavigator) {
      rows.push([keys("`"), "Navigator, with notes and the next slide"]);
    }
    if (variableStore.initialValues.size > 0) {
      rows.push([keys("R"), "Put back everything that was changed by hand"]);
    }
    if (options.isLive()) {
      rows.push([keys("Q"), "Code for the audience to join"]);
    }
    rows.push([keys("?"), "These shortcuts"]);

    const deckKeys = options.shortcutKeys.filter((key) => !["s", "c", "e"].includes(key));
    const style = doc.createElement("style");
    style.textContent = STYLES;
    element = doc.createElement("div");
    element.className = "presenter-help";
    element.setAttribute(CONTROLS_ATTRIBUTE, "");
    const panel = doc.createElement("div");
    panel.className = "presenter-help-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Keyboard shortcuts");
    // Only fixed text and the deck's own shortcut keys go in, escaped
    panel.innerHTML = `
      <h2>Keyboard shortcuts</h2>
      <dl>${rows.map(([key, action]) => `<dt>${key}</dt><dd>${action}</dd>`).join("")}</dl>
      ${
        deckKeys.length > 0
          ? `<h3>This presentation</h3><p style="margin:0">${keys("Alt")} and ${deckKeys
              .map((key) => keys(escapeHtml(key)))
              .join(" ")} jump to the presentation's own places.</p>`
          : ""
      }`;
    element.append(style, panel);
    element.addEventListener("click", (event) => {
      if (event.target === element) {
        close();
      }
    });
    container.appendChild(element);
  };

  return {
    get isShown() {
      return element !== null;
    },
    toggle: () => (element === null ? open() : close()),
    hide: close,
    destroy: close,
  };
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}
