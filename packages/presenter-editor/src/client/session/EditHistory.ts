import type { HistoryState } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";
import type { Session } from "./PresentationFrame";
import { findChangedSlide, getSlideStates } from "./slideChanges";

/** Undoing and redoing changes to the code, and the buttons for them. */
export class EditHistory {
  readonly undoButton = this.createButton("undo", "Undo", "⌘Z");
  readonly redoButton = this.createButton("redo", "Redo", "⇧⌘Z");
  /** The slides from before undoing or redoing something, to find out what that changed */
  private slidesBeforeChange: string[] | null = null;

  constructor(private readonly editor: Editor) {}

  /** Undoes or redoes the last thing that changed the code. */
  change(method: "undo" | "redo"): Promise<void> {
    const { agents, frame, messages, session } = this.editor;
    const action = async () => {
      if (agents.isLocked()) {
        return;
      }
      messages.hideNote();
      const current = this.editor.session ?? session;
      const history = await api[method]();
      this.show(history);
      if (history.didChange) {
        this.slidesBeforeChange ??= current && getSlideStates(current.presentation);
        frame.expectReload();
      }
    };
    return this.editor.edits.run(action, { canRunWithoutPresentation: true });
  }

  /** Whether the presentation is reloading because something was undone or redone. */
  get isChanging(): boolean {
    return this.slidesBeforeChange !== null;
  }

  /** Returns a slide that undoing or redoing changed, if none of it was on the current one. */
  takeChangedSlide({ presentation }: Session): number | null {
    const before = this.slidesBeforeChange;
    this.slidesBeforeChange = null;
    return before === null
      ? null
      : findChangedSlide(before, presentation, this.editor.position.slideIndex);
  }

  /** Shows whether there's anything to undo or redo, after something that can change that. */
  show({ canRedo, canUndo, didChange }: HistoryState): void {
    this.undoButton.disabled = !canUndo;
    this.redoButton.disabled = !canRedo;
    if (didChange) {
      this.editor.agents.onFilesChange();
    }
  }

  private createButton(
    method: "undo" | "redo",
    label: string,
    shortcut: string,
  ): HTMLButtonElement {
    return createElement(
      "button",
      {
        className: "icon-button",
        disabled: true,
        title: `${label} (${shortcut})`,
        ariaLabel: label,
        onclick: () => void this.change(method),
      },
      [createIcon(method)],
    );
  }
}
