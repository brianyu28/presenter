import type { SlideObject } from "presenter";

import { getAnchorFractions } from "../canvas/handles";
import type { Editor } from "../editor";
import type { PropertyValues } from "../edits/PropertyEdits";
import { createElement } from "../interface/dom";
import { INPUT_SETTINGS } from "../edits/planEdit";
import { areEqual } from "../values";
import {
  getString,
  getStyledText,
  getTextContent,
  StyledText,
  takeSharedStyles,
  withPlaceholder,
  TextStyle,
} from "./styledText";
import { NumberEditor } from "./NumberEditor";
import { getTextValue } from "./numberText";
import { StyledTextField } from "./StyledTextField";
import { getTextBoxPadding, hasTextBox } from "./textBox";
import { TextToolbar } from "./TextToolbar";

interface OpenText {
  readonly element: HTMLElement;
  readonly field: StyledTextField;
  readonly initialText: StyledText;
  readonly initialContent: unknown;
  /** Keeps the toolbar in view as the text or the toolbar changes size */
  readonly resizeObserver: ResizeObserver;
}

const STYLE_KEYS: readonly (keyof TextStyle)[] = [
  "color",
  "fontFamily",
  "fontSize",
  "fontStyle",
  "fontWeight",
  "letterSpacing",
  "ligatures",
  "strikethrough",
  "subscript",
  "superscript",
  "underline",
];
/** How far the toolbar stays from the text and from the edges of the editing area, in pixels. */
const TOOLBAR_GAP = 8;

/** Changes text on the slide, where it is. */
export class TextEditor {
  private current: OpenText | null = null;
  /** Changes the number of text that shows one, rather than its text */
  private readonly numbers: NumberEditor;

  constructor(private readonly editor: Editor) {
    this.numbers = new NumberEditor(editor);
  }

  /** Whether an element is part of the text that's being edited, or its toolbar. */
  contains(element: Element): boolean {
    return (this.current?.element.contains(element) ?? false) || this.numbers.contains(element);
  }

  /** Lets a text object's text be changed, as part of an action. */
  async open(object: SlideObject): Promise<void> {
    const { agents, overlay, propertyEdits, preview, source, stage, styles } = this.editor;
    this.close(true);
    if (agents.isLocked()) {
      return;
    }
    await source.loadSources([object]);
    const { session } = this.editor;
    const drawing = stage.getDrawing(object);
    const bounds = session?.hitTester.getBounds(object);
    const canvasRect = session?.renderer.state.canvas?.getBoundingClientRect();
    const state = source.getEditedState(object);
    if (getTextValue(state) !== null) {
      this.numbers.open(object);
      return;
    }
    const text = getStyledText(state["text"]);
    if (!drawing || !bounds || !canvasRect) {
      return;
    }
    if (text === null || !source.canChangeText(object)) {
      const textSource = source.getSource(object, "text");
      propertyEdits.showLock(
        object,
        [textSource],
        textSource.text === null
          ? "This text is made by code, so it can only be changed there."
          : undefined,
      );
      return;
    }

    const { a, b } = drawing.drawnTransform;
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
    const { style } = field.element;
    style.lineHeight = String(state["lineSpacing"] ?? 1);
    style.textAlign = String(state["alignment"] ?? "left");
    // Text in a box is edited inside the box's padding, with the box still showing behind it
    const isBoxed = hasTextBox(state);
    const padding = getTextBoxPadding(isBoxed ? state : {});
    style.boxSizing = "border-box";
    style.paddingInline = `${padding.x * scale}px`;
    if (typeof state["width"] === "number") {
      style.whiteSpace = "pre-wrap";
      style.width = `${state["width"] * scale}px`;
    } else if (typeof state["maxWidth"] === "number") {
      style.whiteSpace = "pre-wrap";
      style.width = "max-content";
      style.maxWidth = `${state["maxWidth"] * scale}px`;
    }
    element.addEventListener("keydown", (event) => this.onKeyDown(event));

    // Slides leave room for all of a font's letters, even if lines are closer together than that.
    // Text in a box goes where it's aligned in the space inside the box's padding.
    const placeText = () => {
      const paddingY = padding.y * scale;
      const boxHeight = bounds.height * canvasScale;
      const textHeight =
        field.element.offsetHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const extraHeight = Math.max(0, boxHeight - textHeight - paddingY * 2);
      const paddingTop = paddingY + extraHeight * padding.verticalFraction;
      style.paddingTop = `${paddingTop}px`;
      style.paddingBottom = `${Math.max(0, boxHeight - textHeight - paddingTop)}px`;
    };
    const resizeObserver = new ResizeObserver(() => {
      // Text in a box stays in place in it as lines are added
      if (isBoxed) {
        placeText();
      }
      this.placeToolbar(element, toolbar.element);
    });
    this.current = {
      element,
      field,
      initialText: text,
      initialContent: state["text"],
      resizeObserver,
    };
    preview.show({ object, values: isBoxed ? { length: 0 } : { opacity: 0 } });
    overlay.element.append(element);
    style.paddingTop = "0px";
    style.paddingBottom = "0px";
    placeText();
    toolbar.update();
    this.placeToolbar(element, toolbar.element);
    resizeObserver.observe(field.element);
    // The toolbar can wrap onto more rows
    resizeObserver.observe(toolbar.element);
    field.focus();
    window.addEventListener("pointerdown", this.onPointerDown, true);
  }

  /** Stops changing the text, if any is open, and saves it if it's different. */
  close(shouldSave: boolean): void {
    this.numbers.close(shouldSave);
    if (this.current === null) {
      return;
    }
    const { element, field, initialContent, initialText, resizeObserver } = this.current;
    this.current = null;
    resizeObserver.disconnect();
    window.removeEventListener("pointerdown", this.onPointerDown, true);
    field.dispose();
    element.remove();
    this.editor.preview.clear();
    if (!shouldSave || areEqual(field.text, initialText)) {
      return;
    }
    const { styles, text } = takeSharedStyles(withPlaceholder(field.text), initialText);
    const content = getTextContent(text, initialContent);
    const values: PropertyValues = {
      ...(areEqual(content, initialContent) ? {} : { text: content }),
      ...styles,
    };
    if (Object.keys(values).length > 0) {
      void this.editor.edits.run(async () => {
        if (this.isStillSelected(initialContent, getString(field.text))) {
          await this.editor.propertyEdits.changeSelected([values], INPUT_SETTINGS);
        }
      });
    }
  }

  /**
   * Puts the toolbar above the text, or below it if there isn't room, and moves it over as little
   * as it takes to keep all of it inside the editing area, which hides anything past its edges.
   */
  private placeToolbar(element: HTMLElement, toolbar: HTMLElement): void {
    const area = this.editor.overlay.element.getBoundingClientRect();
    // A narrow editing area puts the toolbar's controls on more than one row
    toolbar.style.maxWidth = `${Math.max(0, area.width - 2 * TOOLBAR_GAP)}px`;
    const text = element.getBoundingClientRect();
    const { width, height } = toolbar.getBoundingClientRect();
    const minLeft = area.left + TOOLBAR_GAP;
    const maxLeft = Math.max(minLeft, area.right - TOOLBAR_GAP - width);
    const minTop = area.top + TOOLBAR_GAP;
    const maxTop = Math.max(minTop, area.bottom - TOOLBAR_GAP - height);
    const centeredLeft = text.left + (text.width - width) / 2;
    const aboveTop = text.top - TOOLBAR_GAP - height;
    const belowTop = text.bottom + TOOLBAR_GAP;
    // If it fits neither above nor below, it goes over the text, on whichever side has more room
    const isBelow =
      aboveTop < minTop && (belowTop <= maxTop || belowTop - maxTop < minTop - aboveTop);
    const top = isBelow ? belowTop : aboveTop;
    const left = Math.min(Math.max(centeredLeft, minLeft), maxLeft);
    toolbar.style.left = `${left - text.left}px`;
    toolbar.style.top = `${Math.min(Math.max(top, minTop), maxTop) - text.top}px`;
  }

  /**
   * Whether the text that was edited is still the selected object, which it may not be if the
   * presentation reloaded because of something else. If not, what was typed is copied instead.
   */
  private isStillSelected(initialContent: unknown, typed: string): boolean {
    const { messages, selection, source } = this.editor;
    const main = selection.getAll().length === 1 ? selection.main : null;
    if (main !== null && areEqual(source.getEditedState(main.object)["text"], initialContent)) {
      return true;
    }
    void navigator.clipboard.writeText(typed).catch(() => {});
    messages.showNote(
      "The text changed in the code while you were typing, so what you typed was copied instead of saved.",
    );
    return false;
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
      // This also closes menus, such as the one for colors. Otherwise it's a way to finish, and
      // keeps what was typed, which couldn't be brought back.
      if (this.current?.element.querySelector(":popover-open") === null) {
        event.preventDefault();
        this.close(true);
      }
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      this.close(true);
    }
  }
}
