import type { SlideObject } from "presenter";
import type { EquationTypesetter } from "presenter/equation";

import type { Editor } from "../editor";
import { INPUT_SETTINGS } from "../edits/planEdit";
import { createElement } from "../interface/dom";

interface OpenEquation {
  readonly object: SlideObject;
  readonly element: HTMLElement;
  readonly field: HTMLTextAreaElement;
  readonly initialLatex: string;
  readonly stopListening: () => void;
}

/** How far the editor stays from the equation, in pixels. */
const GAP = 8;
const HINT = "Enter to save, Shift+Enter for a new line, Esc to cancel";

/** Changes an equation's LaTeX in a box beside it, showing each change on the slide. */
export class EquationEditor {
  private current: OpenEquation | null = null;

  constructor(private readonly editor: Editor) {}

  /** Whether an element is part of the equation editor. */
  contains(element: Element): boolean {
    return this.current?.element.contains(element) ?? false;
  }

  /** Lets an equation's LaTeX be changed, as part of an action. */
  async open(object: SlideObject): Promise<void> {
    const { agents, overlay, propertyEdits, source } = this.editor;
    this.close(true);
    if (agents.isLocked()) {
      return;
    }
    await source.loadSources([object]);
    const bounds = this.editor.session?.hitTester.getBounds(object);
    const canvasRect = this.editor.session?.renderer.state.canvas?.getBoundingClientRect();
    const latex = source.getCurrentState(object)["latex"];
    if (!bounds || !canvasRect || typeof latex !== "string") {
      return;
    }
    const latexSource = source.getSource(object, "latex");
    if (latexSource.choice === null || latexSource.text === null) {
      propertyEdits.showLock(
        object,
        [latexSource],
        latexSource.text === null
          ? "This equation is made by code, so it can only be changed there."
          : undefined,
      );
      return;
    }

    const status = createElement("div", { className: "equation-status" }, [HINT]);
    const field = createElement("textarea", {
      className: "equation-field",
      value: latex,
      rows: 1,
      spellcheck: false,
      ariaLabel: "LaTeX",
      oninput: () => this.update(),
    });
    const element = createElement("div", { className: "equation-editor" }, [field, status]);
    element.addEventListener("keydown", (event) => this.onKeyDown(event));

    // Errors can only be read once anything the equation needs has loaded
    const typesetter = (object as unknown as { typesetter: EquationTypesetter }).typesetter;
    const stopListening = typesetter.subscribe(() => this.showStatus());
    this.current = { object, element, field, initialLatex: latex, stopListening };
    overlay.element.append(element);

    const scale = this.editor.stage.getCanvasScale();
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

    this.fitField();
    field.focus();
    field.select();
    window.addEventListener("pointerdown", this.onPointerDown, true);
  }

  /** Stops changing the equation, if one is open, and saves it if it's different. */
  close(shouldSave: boolean): void {
    if (this.current === null) {
      return;
    }
    const { element, field, initialLatex, stopListening } = this.current;
    this.current = null;
    stopListening();
    window.removeEventListener("pointerdown", this.onPointerDown, true);
    element.remove();
    this.editor.preview.clear();
    const latex = field.value;
    if (!shouldSave || latex === initialLatex) {
      return;
    }
    void this.editor.edits.run(async () => {
      if (this.isStillSelected(initialLatex, latex)) {
        await this.editor.propertyEdits.changeSelected([{ latex }], INPUT_SETTINGS);
      }
    });
  }

  /** Shows the equation as it's typed. */
  private update(): void {
    if (this.current === null) {
      return;
    }
    const { field, object } = this.current;
    this.fitField();
    this.editor.preview.show({ object, values: { latex: field.value } });
    this.showStatus();
  }

  /** Says what's wrong with the LaTeX, if anything, or else how to save it. */
  private showStatus(): void {
    if (this.current === null) {
      return;
    }
    const { element, field, object } = this.current;
    const { display, typesetter } = object as unknown as {
      display: boolean;
      typesetter: EquationTypesetter;
    };
    const result = typesetter.typeset(field.value, display);
    const error =
      result.status === "ready"
        ? result.layout.error
        : result.status === "failed"
          ? result.error.message
          : null;
    const status = element.querySelector(".equation-status")!;
    status.textContent = error ?? HINT;
    status.classList.toggle("error", error !== null);
  }

  /** Makes the field as tall as its lines. */
  private fitField(): void {
    const field = this.current?.field;
    if (field !== undefined) {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight}px`;
    }
  }

  /**
   * Whether the equation that was edited is still the selected object, which it may not be if the
   * presentation reloaded because of something else. If not, what was typed is copied instead.
   */
  private isStillSelected(initialLatex: string, typed: string): boolean {
    const { messages, selection, source } = this.editor;
    const main = selection.getAll().length === 1 ? selection.main : null;
    if (main !== null && source.getCurrentState(main.object)["latex"] === initialLatex) {
      return true;
    }
    void navigator.clipboard.writeText(typed).catch(() => {});
    messages.showNote(
      "The equation changed in the code while you were typing, so what you typed was copied instead of saved.",
    );
    return false;
  }

  private readonly onPointerDown = ({ target }: PointerEvent): void => {
    if (target instanceof Node && this.current?.element.contains(target) === false) {
      this.close(true);
    }
  };

  private onKeyDown(event: KeyboardEvent): void {
    // Shortcuts are for what's on the slide, rather than for the equation
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      this.close(false);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      this.close(true);
    }
  }
}
