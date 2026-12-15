import type { CodeSaveResult, SiteInfo } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { CodePanel } from "../code/CodePanel";

/** Where the tab that's open next to the slide is remembered */
const PANEL_TAB_KEY = "presenterEditor:panelTab";

/** The narrowest and widest that the panel next to the slide can be, in pixels */
const MIN_PANEL_WIDTH = 280;
const MAX_PANEL_PROPORTION = 0.6;

export type PanelTab = "properties" | "prompts" | "code";

const PANEL_TABS: readonly PanelTab[] = ["code", "properties", "prompts"];

/** The panel next to the slide, and its tabs. */
export class SidePanel {
  tab: PanelTab = "properties";
  readonly codePanel = new CodePanel({
    onRead: (file) => api.readCode({ file }),
    onSave: (file, before, code) => this.saveCode(file, before, code),
    onOpenInEditor: (file, line) => void api.openInEditor({ file, line, column: 1 }),
  });
  private readonly tabButtons: Record<PanelTab, HTMLButtonElement> = {
    properties: createElement(
      "button",
      { title: "Properties (2)", onclick: () => this.showTab("properties") },
      ["Properties"],
    ),
    prompts: createElement(
      "button",
      { title: "Prompts (3)", onclick: () => this.showTab("prompts") },
      ["Prompts"],
    ),
    code: createElement("button", { title: "Code (1)", onclick: () => this.showTab("code") }, [
      "Code",
    ]),
  };
  private readonly resizer = createElement("div", {
    className: "panel-resizer",
    title: "Drag to resize",
    onpointerdown: (event) => this.startResizing(event),
  });
  readonly element: HTMLElement;
  /** What the code panel last showed, to know whether to scroll to it */
  private codeKey = "";

  constructor(private readonly editor: Editor) {
    this.element = createElement("aside", {}, [
      this.resizer,
      createElement(
        "div",
        { className: "tabs" },
        PANEL_TABS.map((tab) => this.tabButtons[tab]),
      ),
      editor.propertiesPanel.element,
      editor.agents.conversations.element,
      this.codePanel.element,
    ]);
  }
  /** Shows whether there are conversations to read, and whether there's anything new in them. */
  showPromptsState({ isShown, isUnread }: { isShown: boolean; isUnread: boolean }): void {
    this.tabButtons.prompts.classList.toggle("unread", isUnread);
    this.tabButtons.prompts.hidden = !isShown;
  }

  start(): void {
    const savedTab = localStorage.getItem(PANEL_TAB_KEY) as PanelTab | null;
    this.showTab(savedTab !== null && PANEL_TABS.includes(savedTab) ? savedTab : "properties");
  }

  setWidth(width: number): void {
    this.element.style.width = `${limitWidth(width)}px`;
  }

  /** Whether a tab is open, which it isn't if the panel is hidden. */
  isShowing(tab: PanelTab): boolean {
    return this.tab === tab && this.editor.settings.current.showPanel;
  }

  /** Resizes the panel next to the slide as its edge is dragged. */
  private startResizing(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = this.element.getBoundingClientRect().width;
    let width = startWidth;
    this.resizer.setPointerCapture(event.pointerId);
    document.body.classList.add("resizing-panel");
    const onMove = (moveEvent: PointerEvent) => {
      width = limitWidth(startWidth + startX - moveEvent.clientX);
      this.setWidth(width);
    };
    const onUp = () => {
      this.resizer.removeEventListener("pointermove", onMove);
      this.resizer.removeEventListener("pointerup", onUp);
      this.resizer.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("resizing-panel");
      void this.editor.settings.save({ panelWidth: width });
    };
    this.resizer.addEventListener("pointermove", onMove);
    this.resizer.addEventListener("pointerup", onUp);
    this.resizer.addEventListener("pointercancel", onUp);
  }

  /** Shows a tab next to the slide, and shows the panel too if it's asked to. */
  showTab(tab: PanelTab, shouldShowPanel = false): void {
    this.tab = tab;
    localStorage.setItem(PANEL_TAB_KEY, tab);
    this.editor.propertiesPanel.element.hidden = tab !== "properties";
    this.editor.agents.conversations.element.hidden = tab !== "prompts";
    for (const [name, button] of Object.entries(this.tabButtons)) {
      button.ariaPressed = String(name === tab);
    }
    this.codePanel.setOpen(tab === "code");
    if (tab === "code") {
      void this.editor.propertiesPanel.update();
    }
    if (shouldShowPanel && !this.editor.settings.current.showPanel) {
      void this.editor.settings.save({ showPanel: true });
    }
    this.editor.agents.updateComposer();
    this.editor.agents.conversations.update();
  }

  /** Shows a tab, or hides the panel if that tab is already showing. */
  toggleTab(tab: PanelTab): void {
    if (this.isShowing(tab)) {
      void this.editor.settings.save({ showPanel: false });
    } else {
      this.showTab(tab, true);
    }
  }

  /** Shows the code for something in the code panel, and scrolls to it if it's different. */
  showCode(location: SiteInfo | undefined): void {
    const place =
      location === undefined
        ? null
        : { file: location.file, start: location.start, end: location.end };
    const key = place === null ? "" : `${place.file}:${place.start}`;
    const shouldScroll = key !== this.codeKey;
    this.codeKey = key;
    void this.codePanel.show(place, shouldScroll);
  }

  /** Saves code that was typed, after anything else that's changing the code. */
  private async saveCode(
    file: string,
    before: string,
    code: string,
  ): Promise<CodeSaveResult | null> {
    const { edits, messages } = this.editor;
    let result: CodeSaveResult | null = null;
    await edits.run(
      async () => {
        try {
          result = await edits.save(() => api.saveCode({ file, before, code }));
        } catch (error) {
          messages.showError(error);
        }
      },
      // Typing can fix code that stops the presentation from loading
      { canRunWithoutPresentation: true },
    );
    return result;
  }
}

function limitWidth(width: number): number {
  return Math.round(
    Math.max(MIN_PANEL_WIDTH, Math.min(width, window.innerWidth * MAX_PANEL_PROPORTION)),
  );
}
