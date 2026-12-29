import { createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";
import { createColorInput, PaletteColor } from "../panel/colorInput";
import { areEqual } from "../values";
import { hasMarker, type Paragraph, type TextStyle } from "./styledText";
import type { StyledTextField } from "./StyledTextField";

interface Toggle {
  readonly button: HTMLButtonElement;
  readonly isOn: (style: Partial<TextStyle>, paragraphs: (Paragraph | null)[]) => boolean;
}

/**
 * Buttons for the most common changes to the text that's selected in a field. The rest are in the
 * Properties panel.
 */
export class TextToolbar {
  readonly element: HTMLElement;
  private readonly toggles: Toggle[];
  private readonly colorSlot = createElement("span", { className: "toolbar-color" });
  private shownColor: TextStyle["color"] | null | undefined = undefined;
  private readonly sizeInput = createElement("input", {
    type: "number",
    min: "1",
    step: "any",
    title: "Font size",
    ariaLabel: "Font size",
    placeholder: "Mixed",
    onchange: () => {
      const fontSize = this.sizeInput.valueAsNumber;
      if (fontSize > 0) {
        this.field.setStyle({ fontSize });
      }
      this.field.focus();
    },
  });

  constructor(
    private readonly field: StyledTextField,
    private readonly getColors: () => PaletteColor[],
  ) {
    const createToggle = (
      label: string | Node,
      title: string,
      isOn: Toggle["isOn"],
      onClick: () => void,
    ): Toggle => ({
      isOn,
      button: createElement(
        "button",
        {
          type: "button",
          title,
          ariaLabel: title,
          // Keeps the focus, and so what's selected, in the text
          onmousedown: (event) => event.preventDefault(),
          onclick: onClick,
        },
        [label],
      ),
    });
    this.toggles = [
      createToggle(
        createElement("b", {}, ["B"]),
        "Bold (⌘B)",
        ({ fontWeight = 0 }) => fontWeight >= 600,
        () => field.toggleBold(),
      ),
      createToggle(
        createElement("i", {}, ["I"]),
        "Italic (⌘I)",
        ({ fontStyle }) => fontStyle === "italic",
        () => field.toggleItalic(),
      ),
      createToggle(
        createElement("u", {}, ["U"]),
        "Underline (⌘U)",
        ({ underline }) => underline === true,
        () => field.toggleLine("underline"),
      ),
      createToggle(
        createElement("s", {}, ["S"]),
        "Strikethrough",
        ({ strikethrough }) => strikethrough === true,
        () => field.toggleLine("strikethrough"),
      ),
      createToggle(
        createIcon("bulletList"),
        "Bulleted list (Tab and ⇧Tab to nest)",
        (_, paragraphs) => paragraphs.every(hasMarker),
        () => field.toggleBullets(),
      ),
      createToggle(
        createElement("span", {}, ["x", createElement("sup", {}, ["2"])]),
        "Superscript",
        ({ superscript }) => superscript === true,
        () => field.toggleScript("superscript"),
      ),
      createToggle(
        createElement("span", {}, ["x", createElement("sub", {}, ["2"])]),
        "Subscript",
        ({ subscript, superscript }) => subscript === true && superscript !== true,
        () => field.toggleScript("subscript"),
      ),
    ];
    this.element = createElement("div", { className: "text-toolbar", role: "toolbar" }, [
      createElement(
        "div",
        { className: "toolbar-row" },
        this.toggles.map(({ button }) => button),
      ),
      createElement("div", { className: "toolbar-row" }, [
        createElement("label", { className: "toolbar-label" }, ["Size", this.sizeInput]),
        this.colorSlot,
      ]),
    ]);
  }

  /** Shows the style of what's selected. */
  update(): void {
    const style = this.field.currentStyle;
    const paragraphs = this.field.currentParagraphs;
    for (const { button, isOn } of this.toggles) {
      button.ariaPressed = String(isOn(style, paragraphs));
    }
    if (document.activeElement !== this.sizeInput) {
      this.sizeInput.value = style.fontSize === undefined ? "" : String(style.fontSize);
    }
    const color = style.color ?? null;
    // Colors that are tried out in the menu come back here, which shouldn't close it
    const isMenuOpen = this.colorSlot.querySelector(":popover-open") !== null;
    if (!isMenuOpen && (this.shownColor === undefined || !areEqual(color, this.shownColor))) {
      this.shownColor = color;
      this.colorSlot.replaceChildren(
        createColorInput(color, this.getColors, (newColor) => {
          this.shownColor = newColor;
          this.field.setStyle({ color: newColor });
        }),
      );
    }
  }
}
