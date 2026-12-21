import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import { INPUT_SETTINGS } from "../edits/planEdit";
import { createElement } from "../interface/dom";
import { getTextValue, getTypedValue, getValueFromTyped, isPercentFormat } from "./numberText";

interface OpenNumber {
  readonly object: SlideObject;
  readonly element: HTMLElement;
  readonly input: HTMLInputElement;
  readonly initialValue: number;
  readonly format: unknown;
}

/** How far the editor stays from the text, in pixels. */
const GAP = 8;
const HINT = "Enter to save, Esc to cancel";

/**
 * Changes the number that a text object shows, in a box beside it, showing it on the slide as it's
 * typed. The text's format stays the same, and is changed in the panel.
 */
export class NumberEditor {
  private current: OpenNumber | null = null;

  constructor(private readonly editor: Editor) {}

  /** Whether an element is part of the number editor. */
  contains(element: Element): boolean {
    return this.current?.element.contains(element) ?? false;
  }

  /** Lets a text's number be changed. Its sources need to be loaded. */
  open(object: SlideObject): void {
    const { overlay, propertyEdits, session, source, stage } = this.editor;
    this.close(true);
    const bounds = session?.hitTester.getBounds(object);
    const canvasRect = session?.renderer.state.canvas?.getBoundingClientRect();
    const state = source.getEditedState(object);
    const value = getTextValue(state);
    if (!bounds || !canvasRect || value === null) {
      return;
    }
    const valueSource = source.getSource(object, "value");
    if (valueSource.choice === null) {
      propertyEdits.showLock(
        object,
        [valueSource],
        valueSource.text === null
          ? "This number is made by code, so it can only be changed there."
          : undefined,
      );
      return;
    }

    const { format } = state;
    const isPercent = isPercentFormat(format);
    const input = createElement("input", {
      type: "number",
      step: "any",
      className: "number-field",
      value: String(getTypedValue(value, format)),
      ariaLabel: isPercent ? "Percentage" : "Number",
      oninput: () => this.update(),
    });
    const status = createElement("div", { className: "number-status" }, [HINT]);
    const element = createElement("div", { className: "number-editor" }, [
      createElement("div", { className: "number-row" }, [
        input,
        isPercent && createElement("span", {}, ["%"]),
      ]),
      status,
    ]);
    element.addEventListener("keydown", (event) => this.onKeyDown(event));
    this.current = { object, element, input, initialValue: value, format };
    overlay.element.append(element);

    const scale = stage.getCanvasScale();
    const centerX = canvasRect.left + (bounds.x + bounds.width / 2) * scale;
    const below = canvasRect.top + (bounds.y + bounds.height) * scale + GAP;
    const above = canvasRect.top + bounds.y * scale - GAP;
    // The presentation's page starts where the overlay does, so these are positions in both
    const { clientHeight, clientWidth } = overlay.element;
    const isAbove = below + element.offsetHeight > clientHeight && above > element.offsetHeight;
    const left = Math.min(
      Math.max(centerX - element.offsetWidth / 2, GAP),
      clientWidth - GAP - element.offsetWidth,
    );
    element.style.left = `${left}px`;
    element.style.top = `${isAbove ? above - element.offsetHeight : below}px`;
    input.focus();
    input.select();
    window.addEventListener("pointerdown", this.onPointerDown, true);
  }

  /** Stops changing the number, if one is open, and saves it if it's different. */
  close(shouldSave: boolean): void {
    if (this.current === null) {
      return;
    }
    const { element, format, initialValue, input } = this.current;
    this.current = null;
    window.removeEventListener("pointerdown", this.onPointerDown, true);
    element.remove();
    this.editor.preview.clear();
    const value = getTypedNumber(input, format);
    if (!shouldSave || value === null || value === initialValue) {
      return;
    }
    void this.editor.edits.run(async () => {
      if (this.isStillSelected(initialValue, input.value)) {
        await this.editor.propertyEdits.changeSelected([{ value }], INPUT_SETTINGS);
      }
    });
  }

  /** Shows the number on the slide as it's typed. */
  private update(): void {
    if (this.current === null) {
      return;
    }
    const { format, input, object } = this.current;
    const value = getTypedNumber(input, format);
    if (value !== null) {
      this.editor.preview.show({ object, values: { value } });
    }
  }

  /**
   * Whether the text that was edited is still the selected object, which it may not be if the
   * presentation reloaded because of something else. If not, what was typed is copied instead.
   */
  private isStillSelected(initialValue: number, typed: string): boolean {
    const { messages, selection, source } = this.editor;
    const main = selection.getAll().length === 1 ? selection.main : null;
    if (main !== null && getTextValue(source.getEditedState(main.object)) === initialValue) {
      return true;
    }
    void navigator.clipboard.writeText(typed).catch(() => {});
    messages.showNote(
      "The number changed in the code while you were typing, so what you typed was copied instead of saved.",
    );
    return false;
  }

  private readonly onPointerDown = ({ target }: PointerEvent): void => {
    if (target instanceof Node && this.current?.element.contains(target) === false) {
      this.close(true);
    }
  };

  private onKeyDown(event: KeyboardEvent): void {
    // Shortcuts are for what's on the slide, rather than for the number
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      this.close(false);
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.close(true);
    }
  }
}

/** Returns the number that's typed in an input, or null if it doesn't have one. */
function getTypedNumber(
  { value, valueAsNumber }: HTMLInputElement,
  format: unknown,
): number | null {
  return value !== "" && Number.isFinite(valueAsNumber)
    ? getValueFromTyped(valueAsNumber, format)
    : null;
}
