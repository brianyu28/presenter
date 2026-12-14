import { Component } from "../shared/protocol";
import { Child, createElement } from "./dom";

/** Creates a button that opens a menu below it, whose contents are made each time that it opens. */
export function createMenuButton(
  label: string,
  title: string,
  createContents: (close: () => void) => Child[],
): HTMLElement {
  const menu = createElement("div", { className: "menu", popover: "auto" });
  const button = createElement("button", { title }, [label]);
  button.popoverTargetElement = menu;
  menu.addEventListener("beforetoggle", (event) => {
    if (event.newState === "open") {
      menu.replaceChildren(
        ...createElement(
          "div",
          {},
          createContents(() => menu.hidePopover()),
        ).childNodes,
      );
      const { bottom, left, top } = button.getBoundingClientRect();
      const isAbove = top > window.innerHeight / 2;
      menu.style.top = isAbove ? "auto" : `${bottom + 4}px`;
      menu.style.bottom = isAbove ? `${window.innerHeight - top + 4}px` : "auto";
      menu.style.left = `${left}px`;
    }
  });
  menu.addEventListener("toggle", (event) => {
    if (event.newState === "open") {
      const overflow = menu.getBoundingClientRect().right - window.innerWidth + 8;
      if (overflow > 0) {
        menu.style.left = `${menu.offsetLeft - overflow}px`;
      }
      menu.querySelector("input")?.focus();
    }
  });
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
