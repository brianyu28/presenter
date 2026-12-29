import type { Editor } from "../editor";
import { createElement } from "./dom";
import { HeaderMenus } from "./HeaderMenus";
import { createIcon } from "./icons";
import { LOGO_SVG } from "./logo";
import { createMenuButton } from "./menu";

/** The bar along the top. */
export class Header {
  readonly element: HTMLElement;
  /** The presentation's title */
  private readonly title = createElement("button", {
    className: "deck-title",
    onclick: () => void this.editor.propertiesPanel.focusPresentation(),
  });
  private readonly sharedCodeLabel = createElement("span", {}, ["Edit shared code"]);
  private readonly sharedCodeButton = createElement(
    "button",
    {
      className: "shared-code-button",
      hidden: true,
      title: "Change code in libraries, which other presentations could be using too",
      ariaLabel: "Edit shared code",
      onclick: () => this.setEditingSharedCode(!this.editor.source.isEditingSharedCode),
    },
    [createIcon("unlock"), this.sharedCodeLabel],
  );
  private readonly end: HTMLElement;
  /** Adds the presentation's 3D models, which only shows for presentations that have 3D */
  private readonly modelsButton: HTMLElement;

  constructor(private readonly editor: Editor) {
    const menus = new HeaderMenus(editor);
    this.modelsButton = createMenuButton(
      [createIcon("model")],
      "3D models",
      (close) => menus.createModelsMenu(close),
      "icon-button",
    );
    this.modelsButton.hidden = true;
    const start = createElement("div", { className: "header-start" }, [createLogo(), this.title]);
    const tools = createElement("div", { className: "header-tools" }, [
      createMenuButton(
        [createIcon("slide"), "Slide"],
        "Add a slide after this one",
        (close) => menus.createSlideMenu(close),
        "tool",
      ),
      createSeparator(),
      createElement(
        "button",
        {
          className: "tool",
          title: "Add text",
          onclick: () => void editor.insertion.addToolbarObject("Text"),
        },
        [createIcon("text"), "Text"],
      ),
      createMenuButton(
        [createIcon("shapes"), "Object"],
        "Add a shape, text box, equation, or image",
        (close) => menus.createShapeMenu(close),
        "tool",
      ),
      createMenuButton(
        [createIcon("component"), "Custom"],
        "Add a component from a library",
        (close) => menus.createComponentMenu(close),
        "tool",
      ),
    ]);
    this.end = createElement("div", { className: "header-end" }, [
      this.sharedCodeButton,
      editor.overview.gridButton,
      createMenuButton(
        [createIcon("theme")],
        "Theme colors and fonts",
        () => menus.createThemeMenu(),
        "icon-button",
      ),
      createMenuButton(
        [createIcon("images")],
        "Images",
        (close) => menus.createImagesMenu(close),
        "icon-button",
      ),
      this.modelsButton,
      createMenuButton(
        [createIcon("export")],
        "Export",
        (close) => menus.createExportMenu(close),
        "icon-button",
      ),
      createSeparator(),
      createMenuButton(
        [createIcon("view")],
        "View",
        (close) => menus.createViewMenu(close),
        "icon-button",
      ),
      createElement(
        "button",
        {
          className: "present-button",
          title: "Present from this slide in a new tab",
          onclick: () => editor.navigation.present(),
        },
        [createIcon("play"), "Present"],
      ),
      createSeparator(),
      editor.history.undoButton,
      editor.history.redoButton,
      createSeparator(),
      createElement(
        "button",
        {
          className: "icon-button",
          title: "Settings (⌘,)",
          ariaLabel: "Settings",
          onclick: () => void editor.settings.open(),
        },
        [createIcon("settings")],
      ),
    ]);
    this.element = createElement("header", {}, [start, tools, this.end]);
  }

  start(): void {
    new ResizeObserver(() => this.fit()).observe(this.end);
  }

  setTitle(title: string): void {
    this.title.textContent = title;
    this.title.title = `${title}: change the presentation’s title and background`;
  }

  /** Shows the button for 3D models, if the presentation can show them. */
  setModelsShown(isShown: boolean): void {
    if (this.modelsButton.hidden === isShown) {
      this.modelsButton.hidden = !isShown;
      this.fit();
    }
  }

  /** Shows the button that lets edits change libraries, if any are used. */
  setSharedCodeShown(isShown: boolean): void {
    this.sharedCodeButton.hidden = !isShown;
    this.fit();
  }

  /** Creates a button that lets edits change libraries, to show with why one can't. */
  createSharedCodeButton(): HTMLElement {
    return createElement("button", { onclick: () => this.setEditingSharedCode(true) }, [
      "Edit shared code",
    ]);
  }

  private setEditingSharedCode(isEditing: boolean): void {
    const { messages, propertiesPanel, source } = this.editor;
    source.isEditingSharedCode = isEditing;
    const label = isEditing ? "Done editing shared code" : "Edit shared code";
    this.sharedCodeLabel.textContent = label;
    this.sharedCodeButton.ariaLabel = label;
    this.sharedCodeButton.ariaPressed = String(isEditing);
    this.fit();
    document.body.classList.toggle("editing-shared-code", isEditing);
    messages.hideNote();
    void propertiesPanel.update();
  }

  /** Leaves out the shared code button's label when the header doesn't have room for it. */
  private fit(): void {
    this.sharedCodeButton.classList.remove("is-compact");
    // The header's end is aligned right, so what doesn't fit spills out on the left
    const isCut =
      this.sharedCodeButton.getBoundingClientRect().left < this.end.getBoundingClientRect().left;
    this.sharedCodeButton.classList.toggle("is-compact", isCut);
  }
}

function createSeparator(): HTMLElement {
  return createElement("span", { className: "separator" });
}

/** Creates the Presenter.js logo, which is also the page's icon. */
function createLogo(): HTMLElement {
  const icon = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (icon !== null) {
    // The browser's tabs don't have the editor's own appearance
    const svg = LOGO_SVG.replace("<svg ", '<svg style="color-scheme: light dark" ');
    icon.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }
  const logo = createElement("span", { className: "logo", ariaHidden: "true" });
  logo.innerHTML = LOGO_SVG;
  return logo;
}
