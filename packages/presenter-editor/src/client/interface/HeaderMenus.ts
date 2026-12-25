import type { Component, ExportKind, MissingPackages } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { getPublicFileUrl } from "../edits/publicFiles";
import type { PanelTab } from "../panel/SidePanel";
import { createExportContents } from "./tools/exports";
import { createImagesContents } from "./tools/images";
import { createModelsContents } from "./tools/models";
import { createThemeContents } from "./tools/theme";
import { Child, createElement, isEnter } from "./dom";
import { createIcon, IconName } from "./icons";
import { createComponentList } from "./menu";

/** Objects that have their own buttons, since they're used the most. */
const TOOLBAR_OBJECTS = ["Text", "Rectangle", "Circle", "Line", "Arrow", "Chart", "Table"];

const EXPORT_NAMES: Record<ExportKind, string> = {
  pdf: "a PDF",
  powerpoint: "a PowerPoint file",
  images: "images",
  notes: "speaker notes",
};

/** What each export is called in a sentence that starts with "Exporting" */
const EXPORT_PHRASES: Record<ExportKind, string> = {
  pdf: "to PDF",
  powerpoint: "to PowerPoint",
  images: "images",
  notes: "speaker notes",
};

const THEME_PROMPT =
  "Make a theme for this presentation, with colors and fonts in a Theme constant that slides use. The theme should ";

interface ViewItem {
  readonly label: string;
  readonly key: string;
  readonly icon: IconName;
  /** Whether it's showing, or null if it's not something that stays open */
  readonly isChecked: boolean | null;
  readonly isEnabled?: boolean;
  readonly onChoose: () => void;
}

/** What's in the menus that the header's buttons open. */
export class HeaderMenus {
  constructor(private readonly editor: Editor) {}

  createSlideMenu(close: () => void): Child[] {
    const { insertion, slideEdits } = this.editor;
    const input = createElement("input", { placeholder: "Slide Name", ariaLabel: "Slide name" });
    const add = (component: Component | null) => {
      close();
      void slideEdits.add(component, input.value.trim());
    };
    const form = createElement(
      "form",
      {
        onsubmit: (event: Event) => {
          event.preventDefault();
          add(null);
        },
      },
      [input, createElement("button", { className: "primary" }, ["Add slide"])],
    );
    const list = createElement("div", { className: "component-list" });
    const update = () => {
      const components = insertion.components.filter(({ kind }) => kind === "slide");
      list.replaceChildren(...createComponentList(components, add));
    };
    update();
    // A file that no slide uses yet doesn't reload the presentation, so this checks for new ones
    void insertion.loadComponents().then(update);
    return [form, list];
  }

  createShapeMenu(close: () => void): Child[] {
    const { insertion } = this.editor;
    const shapes: [name: string, icon: IconName, onChoose: () => void][] = [
      ["Text box", "textBox", () => void insertion.addToolbarObject("Text", true)],
      ...TOOLBAR_OBJECTS.filter((name) => name !== "Text").map(
        (name): [string, IconName, () => void] => [
          name,
          name.toLowerCase() as IconName,
          () => void insertion.addToolbarObject(name),
        ],
      ),
      ["Equation", "equation", () => void insertion.addEquation()],
      ["Image", "image", () => insertion.imageInput.click()],
    ];
    return [
      createElement(
        "div",
        { className: "shape-menu" },
        shapes.map(([name, icon, onChoose]) =>
          createElement(
            "button",
            {
              onclick: () => {
                close();
                onChoose();
              },
            },
            [createIcon(icon), createElement("span", {}, [name])],
          ),
        ),
      ),
    ];
  }

  createComponentMenu(close: () => void): Child[] {
    const { insertion } = this.editor;
    const getComponents = () =>
      insertion.components.filter(
        ({ kind, name }) =>
          kind === "object" && ![...TOOLBAR_OBJECTS, "Equation"].includes(name.split(".").at(-1)!),
      );
    const empty = this.createNoComponents(close);
    const list = createElement("div", { className: "component-list" });
    const search = createElement("input", {
      type: "search",
      placeholder: "Search",
      ariaLabel: "Search components",
      oninput: () => update(),
      onkeydown: (event) => {
        if (isEnter(event)) {
          // The key would otherwise also press whichever button is focused once the menu closes
          event.preventDefault();
          list.querySelector("button")?.click();
        }
      },
    });
    const update = () => {
      const components = getComponents();
      const wasEmpty = search.hidden;
      empty.hidden = components.length > 0;
      search.hidden = components.length === 0;
      if (wasEmpty && !search.hidden && search.isConnected) {
        search.focus();
      }
      const text = search.value.toLowerCase();
      const matches = components.filter(({ name }) => name.toLowerCase().includes(text));
      const add = (component: Component) => {
        close();
        void insertion.addObject(component);
      };
      list.replaceChildren(...createComponentList(matches, add));
    };
    update();
    // A file that no slide uses yet doesn't reload the presentation, so this checks for new ones
    void insertion.loadComponents().then(update);
    return [empty, search, list];
  }

  createThemeMenu(): Child[] {
    const { agents, source, styles } = this.editor;
    return [
      createThemeContents({
        getTheme: () => api.getTheme(),
        getPalette: () => styles.getColors(),
        canEditLibraries: source.isEditingSharedCode,
        onChange: (group, value, text) => styles.setThemeValue(group, value, text),
        onAsk: agents.current === undefined ? null : () => agents.startPrompt(THEME_PROMPT),
      }),
    ];
  }

  createImagesMenu(close: () => void): Child[] {
    const { insertion } = this.editor;
    return [
      createImagesContents(
        {
          getImages: () => api.getImages(),
          getUrl: getPublicFileUrl,
          onInsert: (image) => void insertion.addDeckImage(image),
          onUpload: () => insertion.imageInput.click(),
        },
        close,
      ),
    ];
  }

  createModelsMenu(close: () => void): Child[] {
    const { insertion } = this.editor;
    return [
      createModelsContents(
        {
          getModels: () => api.getModels(),
          onInsert: (model) => void insertion.models.addDeckModel(model),
          onUpload: () => insertion.models.input.click(),
        },
        close,
      ),
    ];
  }

  createExportMenu(close: () => void): Child[] {
    return createExportContents((kind) => void this.exportDeck(kind), close);
  }

  createViewMenu(close: () => void): Child[] {
    const { agents, keyboard, overview, settings, sidePanel } = this.editor;
    const { showPanel, showSlides, showTimeline } = settings.current;
    const createItem = ({ icon, isChecked, isEnabled = true, key, label, onChoose }: ViewItem) =>
      createElement(
        "button",
        {
          className: "view-item",
          disabled: !isEnabled,
          title: isEnabled ? "" : agents.problem,
          role: isChecked === null ? "menuitem" : "menuitemcheckbox",
          ariaChecked: isChecked === null ? null : String(isChecked),
          onclick: () => {
            close();
            onChoose();
          },
        },
        [createIcon(icon), createElement("span", {}, [label]), createElement("kbd", {}, [key])],
      );
    const createTabItem = (
      label: string,
      key: string,
      icon: IconName,
      tab: PanelTab,
    ): ViewItem => ({
      label,
      key,
      icon,
      isChecked: sidePanel.isShowing(tab),
      onChoose: () => sidePanel.toggleTab(tab),
    });
    const sections: ViewItem[][] = [
      [
        {
          label: "Slides",
          key: "[",
          icon: "sidebarLeft",
          isChecked: showSlides,
          onChoose: () => void settings.save({ showSlides: !showSlides }),
        },
        {
          label: "Animations",
          key: "A",
          icon: "panelBottom",
          isChecked: showTimeline,
          onChoose: () => void settings.save({ showTimeline: !showTimeline }),
        },
        {
          label: "Prompt box",
          key: "P",
          icon: "chat",
          isChecked: agents.isComposerShown,
          isEnabled: agents.current !== undefined,
          onChoose: () => agents.toggleComposer(),
        },
        {
          label: "Side panel",
          key: "]",
          icon: "sidebarRight",
          isChecked: showPanel,
          onChoose: () => void settings.save({ showPanel: !showPanel }),
        },
      ],
      [
        createTabItem("Code", "1", "code", "code"),
        createTabItem("Properties", "2", "properties", "properties"),
        createTabItem("Prompts", "3", "history", "prompts"),
      ],
      [
        {
          label: "All slides",
          key: "`",
          icon: "grid",
          isChecked: overview.gridView.isOpen,
          onChoose: () => overview.toggleGrid(),
        },
        {
          label: "Keyboard shortcuts",
          key: "?",
          icon: "keyboard",
          isChecked: null,
          onChoose: () => keyboard.shortcutsDialog.open(),
        },
      ],
    ];
    const children = sections
      .flatMap((items) => [createElement("hr"), ...items.map(createItem)])
      .slice(1);
    return [createElement("div", { className: "view-menu", role: "menu" }, children)];
  }

  private createNoComponents(close: () => void): HTMLElement {
    const { agents } = this.editor;
    const ask = () => {
      close();
      agents.startPrompt("Make a reusable component for ");
    };
    return createElement("div", { className: "empty-state" }, [
      createIcon("component"),
      createElement("p", {}, ["This presentation has no reusable components yet."]),
      createElement("small", {}, [
        "Presentations can define functions that generate visuals shared in multiple places.",
      ]),
      agents.current !== undefined &&
        createElement("button", { onclick: ask }, ["Ask for a component"]),
    ]);
  }

  private async exportDeck(kind: ExportKind): Promise<void> {
    const { messages } = this.editor;
    messages.showMessage(`Exporting ${EXPORT_NAMES[kind]}. This can take a minute…`, false, true);
    try {
      const result = await api.exportDeck({ kind });
      if ("missing" in result) {
        this.offerInstall(kind, result.missing);
        return;
      }
      const { file } = result;
      messages.hideMessage();
      messages.showNote(
        `Exported ${file.split("/").at(-1) ?? file}.`,
        createElement("button", { onclick: () => void api.revealFile({ file }) }, ["Show file"]),
      );
    } catch (error) {
      messages.showError(error);
    }
  }

  /** Says which packages an export needs, and offers to install them and try again. */
  private offerInstall(kind: ExportKind, { command, packages }: MissingPackages): void {
    const { messages } = this.editor;
    const names = packages.join(" and ");
    const codeNames = packages.flatMap((name, index) => [
      index > 0 && " and ",
      createElement("code", {}, [name]),
    ]);
    const install = async () => {
      messages.showMessage(`Installing ${names}…`, false, true);
      try {
        await api.installPackages({ packages });
      } catch (error) {
        messages.showError(error);
        return;
      }
      await this.exportDeck(kind);
    };
    messages.showMessage(
      createElement("div", {}, [
        `Exporting ${EXPORT_PHRASES[kind]} requires `,
        ...codeNames,
        " to be installed: ",
        createElement("code", { className: "command" }, [command]),
      ]),
      true,
      true,
      createElement("button", { className: "primary", onclick: () => void install() }, [
        "Install and Retry Export",
      ]),
    );
  }
}
