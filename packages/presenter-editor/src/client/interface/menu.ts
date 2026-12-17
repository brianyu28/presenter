import { Component } from "../../shared/protocol";
import { Child, createElement } from "./dom";

/** Makes a button open a menu next to it, which is made or updated each time that it opens. */
export function addMenu(button: HTMLButtonElement, menu: HTMLElement, onOpen: () => void): void {
  menu.classList.add("menu");
  menu.popover = "auto";
  button.popoverTargetElement = menu;
  menu.addEventListener("beforetoggle", (event) => {
    if (event.newState === "open") {
      onOpen();
      const { bottom, left, top } = button.getBoundingClientRect();
      const isAbove = top > window.innerHeight / 2;
      menu.style.top = isAbove ? "auto" : `${bottom + 4}px`;
      menu.style.bottom = isAbove ? `${window.innerHeight - top + 4}px` : "auto";
      menu.style.left = `${left}px`;
      menu.style.maxHeight = `${(isAbove ? top : window.innerHeight - bottom) - 12}px`;
    }
  });
  menu.addEventListener("toggle", (event) => {
    if (event.newState === "open") {
      const overflow = menu.getBoundingClientRect().right - window.innerWidth + 8;
      if (overflow > 0) {
        menu.style.left = `${menu.offsetLeft - overflow}px`;
      }
      menu.querySelector<HTMLElement>("input:checked, input:not([type='radio'])")?.focus();
    }
  });
}

/** Creates a button that opens a menu, whose contents are made each time that it opens. */
export function createMenuButton(
  label: string | Child[],
  title: string,
  createContents: (close: () => void) => Child[],
  className = "",
): HTMLElement {
  const menu = createElement("div");
  const button = createElement(
    "button",
    { title, className },
    Array.isArray(label) ? label : [label],
  );
  addMenu(button, menu, () =>
    menu.replaceChildren(
      ...createElement(
        "div",
        {},
        createContents(() => menu.hidePopover()),
      ).childNodes,
    ),
  );
  return createElement("span", { className: "menu-button" }, [button, menu]);
}

/** Creates a list of components to choose from, grouped by the library that they're from. */
export function createComponentList(
  components: Component[],
  onChoose: (component: Component) => void,
): HTMLElement[] {
  const libraries = [...new Set(components.map(({ library }) => library))];
  return libraries.map((library) =>
    createElement("section", {}, [
      createElement("h3", {}, [library ?? "This presentation"]),
      createElement(
        "ul",
        {},
        components
          .filter((component) => component.library === library)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((component) =>
            createElement("li", {}, [
              createElement(
                "button",
                { title: component.description, onclick: () => onChoose(component) },
                [component.name],
              ),
            ]),
          ),
      ),
    ]),
  );
}

export type ContextMenuItem =
  | {
      readonly label: string;
      readonly shortcut?: string;
      readonly onChoose: () => void;
      readonly isEnabled?: boolean;
      readonly isDestructive?: boolean;
    }
  | "separator";

/** Whether a mouse button is held down, since a menu that opens then would close when it's let go */
let isPointerDown = false;
window.addEventListener("pointerdown", () => (isPointerDown = true), true);
for (const type of ["pointerup", "pointercancel"]) {
  window.addEventListener(type, () => (isPointerDown = false), true);
}

/**
 * Shows a menu where the pointer is, like the one that the system shows for a right-click. It
 * stays open until something in it is chosen, or until a click somewhere else or Escape.
 */
export function showContextMenu(
  event: Pick<MouseEvent, "clientX" | "clientY">,
  items: ContextMenuItem[],
  /** Called when it closes, after anything chosen in it */
  onClose?: () => void,
): void {
  // On macOS, right-clicks open menus when the button goes down, and the browser closes a menu
  // when a click ends outside of it, which this one would right away
  if (isPointerDown) {
    window.addEventListener(
      "pointerup",
      () => setTimeout(() => openContextMenu(event, items, onClose)),
      { once: true },
    );
  } else {
    openContextMenu(event, items, onClose);
  }
}

function openContextMenu(
  { clientX, clientY }: Pick<MouseEvent, "clientX" | "clientY">,
  items: ContextMenuItem[],
  onClose: (() => void) | undefined,
): void {
  const menu = createElement(
    "div",
    { className: "menu context-menu", role: "menu" },
    items.map((item) =>
      item === "separator"
        ? createElement("hr")
        : createElement(
            "button",
            {
              className: item.isDestructive ? "context-item destructive" : "context-item",
              role: "menuitem",
              disabled: item.isEnabled === false,
              onclick: () => {
                menu.hidePopover();
                item.onChoose();
              },
            },
            [
              createElement("span", {}, [item.label]),
              item.shortcut !== undefined && createElement("kbd", {}, [item.shortcut]),
            ],
          ),
    ),
  );
  menu.popover = "auto";
  menu.addEventListener("toggle", (event) => {
    if (event.newState === "closed") {
      menu.remove();
      onClose?.();
    }
  });
  document.body.append(menu);
  menu.showPopover();
  // Stays on the screen, by opening up or to the left if there isn't room
  const { height, width } = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(clientX, window.innerWidth - width - 8)}px`;
  menu.style.top = `${clientY + height > window.innerHeight - 8 ? clientY - height : clientY}px`;
}
