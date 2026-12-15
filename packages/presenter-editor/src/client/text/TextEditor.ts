import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import type { PropertyValues } from "../edits/PropertyEdits";
import { createElement } from "../interface/dom";
import { areEqual } from "../values";
import {
  getStyledText,
  getTextContent,
  StyledText,
  takeSharedStyles,
  TextStyle,
} from "./styledText";
import { StyledTextField } from "./StyledTextField";
import { TextToolbar } from "./TextToolbar";

interface OpenText {
  readonly element: HTMLElement;
  readonly field: StyledTextField;
  readonly initialText: StyledText;
  readonly initialContent: unknown;
}

const STYLE_KEYS: readonly (keyof TextStyle)[] = [
  "color",
  "fontFamily",
  "fontSize",
  "fontStyle",
  "fontWeight",
  "letterSpacing",
  "ligatures",
  "subscript",
  "superscript",
];
/** How much room the toolbar needs above the text, in pixels. */
const TOOLBAR_SPACE = 48;

/** Changes text on the slide, where it is. */
export class TextEditor {
  private current: OpenText | null = null;

  constructor(private readonly editor: Editor) {}

  /** Lets a text object's text be changed, as part of an action. */
  async open(object: SlideObject): Promise<void> {
    const { agents, overlay, panel, preview, source, stage, styles } = this.editor;
    this.close(true);
    if (agents.isLocked()) {
      return;
    }
    await source.loadSources([object]);
    const { session } = this.editor;
    const drawing = stage.getDrawing(object);
    const bounds = session?.hitTester.getBounds(object);
    const canvasRect = session?.renderer.state.canvas?.getBoundingClientRect();
    const state = source.getCurrentState(object);
    const text = getStyledText(state["text"]);
    if (!drawing || !bounds || !canvasRect) {
      return;
    }
    if (text === null || source.getSource(object, "text").choice === null) {
      panel.focusText();
      return;
    }

    const { a, b } = drawing.transform;
    const canvasScale = stage.getCanvasScale();
    const scale = canvasScale * Math.hypot(a, b);
    const baseStyle = Object.fromEntries(
      STYLE_KEYS.map((key) => [key, state[key]]),
    ) as unknown as TextStyle;
    const field = new StyledTextField(text, baseStyle, scale, () => toolbar.update());
    const toolbar = new TextToolbar(field, () => styles.getColors());
    const element = createElement("div", { className: "text-editor" }, [
      toolbar.element,
      field.element,
    ]);
    // Text grows away from its anchor
    const anchor = getAnchorFractions(String(state["anchor"]));
    const top = canvasRect.top + (bounds.y + bounds.height * anchor.y) * canvasScale;
    element.style.left = `${canvasRect.left + (bounds.x + bounds.width * anchor.x) * canvasScale}px`;
    element.style.top = `${top}px`;
    element.style.translate = `${-anchor.x * 100}% ${-anchor.y * 100}%`;
    element.classList.toggle(
      "toolbar-below",
      canvasRect.top + bounds.y * canvasScale < overlay.element.offsetTop + TOOLBAR_SPACE,
    );
    const { style } = field.element;
    style.lineHeight = String(state["lineSpacing"] ?? 1);
    style.textAlign = String(state["alignment"] ?? "left");
    if (typeof state["width"] === "number") {
      style.whiteSpace = "pre-wrap";
      style.width = `${state["width"] * scale}px`;
    }
    element.addEventListener("keydown", (event) => this.onKeyDown(event));

    this.current = { element, field, initialText: text, initialContent: state["text"] };
    preview.show({ object, values: { opacity: 0 } });
    overlay.element.append(element);
    // Slides leave room for all of a font's letters, even if lines are closer together than that
    const extraHeight = bounds.height * canvasScale - field.element.offsetHeight;
    style.paddingBlock = `${Math.max(0, extraHeight / 2)}px`;
    toolbar.update();
    field.focus();
    window.addEventListener("pointerdown", this.onPointerDown, true);
  }

  /** Stops changing the text, if any is open, and saves it if it's different. */
  close(shouldSave: boolean): void {
    if (this.current === null) {
      return;
    }
    const { element, field, initialContent, initialText } = this.current;
    this.current = null;
    window.removeEventListener("pointerdown", this.onPointerDown, true);
    field.dispose();
    element.remove();
    this.editor.preview.clear();
    if (!shouldSave || areEqual(field.text, initialText)) {
      return;
    }
    const { styles, text } = takeSharedStyles(field.text, initialText);
    const content = getTextContent(text, initialContent);
    const values: PropertyValues = {
      ...(areEqual(content, initialContent) ? {} : { text: content }),
      ...styles,
    };
    if (Object.keys(values).length > 0) {
      this.editor.properties.change(values);
    }
  }

  private readonly onPointerDown = ({ target }: PointerEvent): void => {
    if (target instanceof Node && this.current?.element.contains(target) === false) {
      this.close(true);
    }
  };

  private onKeyDown(event: KeyboardEvent): void {
    // Shortcuts are for what's on the slide, rather than for the text
    event.stopPropagation();
    if (event.key === "Escape") {
      // This also closes menus, such as the one for colors
      if (this.current?.element.querySelector(":popover-open") === null) {
        event.preventDefault();
        this.close(false);
      }
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      this.close(true);
    }
  }
}

/** Returns where an anchor is, from 0 at the top left to 1 at the bottom right. */
function getAnchorFractions(anchor: string): { x: number; y: number } {
  return {
    x: anchor.endsWith("Left") ? 0 : anchor.endsWith("Right") ? 1 : 0.5,
    y: anchor.startsWith("Top") ? 0 : anchor.startsWith("Bottom") ? 1 : 0.5,
  };
}
