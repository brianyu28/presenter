import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import type { PropertyValues } from "../edits/PropertyEdits";
import { createElement } from "../interface/dom";
import { INPUT_SETTINGS } from "../edits/planEdit";
import { confirmAction } from "../interface/dialog";
import { areEqual } from "../values";
import {
  getString,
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
  /** Keeps the toolbar in view as the text changes size */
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
  "subscript",
  "superscript",
];
/** How far the toolbar stays from the text and from the edges of the editing area, in pixels. */
const TOOLBAR_GAP = 8;

/** Changes text on the slide, where it is. */
export class TextEditor {
  private current: OpenText | null = null;

  constructor(private readonly editor: Editor) {}

  /** Whether an element is part of the text that's being edited, or its toolbar. */
  contains(element: Element): boolean {
    return this.current?.element.contains(element) ?? false;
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
    const state = source.getCurrentState(object);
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
    const { style } = field.element;
    style.lineHeight = String(state["lineSpacing"] ?? 1);
    style.textAlign = String(state["alignment"] ?? "left");
    if (typeof state["width"] === "number") {
      style.whiteSpace = "pre-wrap";
      style.width = `${state["width"] * scale}px`;
    }
    element.addEventListener("keydown", (event) => this.onKeyDown(event));

    const resizeObserver = new ResizeObserver(() => this.placeToolbar(element, toolbar.element));
    this.current = {
      element,
      field,
      initialText: text,
      initialContent: state["text"],
      resizeObserver,
    };
    preview.show({ object, values: { opacity: 0 } });
    overlay.element.append(element);
    // Slides leave room for all of a font's letters, even if lines are closer together than that
    const extraHeight = bounds.height * canvasScale - field.element.offsetHeight;
    style.paddingBlock = `${Math.max(0, extraHeight / 2)}px`;
    toolbar.update();
    this.placeToolbar(element, toolbar.element);
    resizeObserver.observe(field.element);
    field.focus();
    window.addEventListener("pointerdown", this.onPointerDown, true);
  }

  /** Stops changing the text, if any is open, and saves it if it's different. */
  close(shouldSave: boolean): void {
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
    if (getString(field.text).trim() === "") {
      void this.offerRemoval(initialContent);
      return;
    }
    const { styles, text } = takeSharedStyles(field.text, initialText);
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

  /** Offers to remove text that was all deleted, since there'd be nothing left to see or select. */
  private async offerRemoval(initialContent: unknown): Promise<void> {
    const shouldRemove = await confirmAction({
      title: "Remove this text?",
      message: "All of its text was deleted, so it would be empty.",
      action: "Remove",
      isDestructive: true,
    });
    if (shouldRemove) {
      await this.editor.edits.run(async () => {
        if (this.isStillSelected(initialContent, null)) {
          await this.editor.objectEdits.removeSelected();
        }
      });
    }
  }

  /**
   * Whether the text that was edited is still the selected object, which it may not be if the
   * presentation reloaded because of something else. If not, what was typed is copied instead.
   */
  private isStillSelected(initialContent: unknown, typed: string | null): boolean {
    const { messages, selection, source } = this.editor;
    const main = selection.getAll().length === 1 ? selection.main : null;
    if (main !== null && areEqual(source.getCurrentState(main.object)["text"], initialContent)) {
      return true;
    }
    if (typed !== null) {
      void navigator.clipboard.writeText(typed).catch(() => {});
    }
    messages.showNote(
      typed === null
        ? "The text changed in the meantime, so it wasn’t removed."
        : "The text changed in the code while you were typing, so what you typed was copied instead of saved.",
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
