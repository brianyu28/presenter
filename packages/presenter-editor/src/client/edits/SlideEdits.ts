import type { Component, HistoryState } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { findItem, FoundItem } from "../session/lists";

/** Changes which slides there are, and their order. */
export class SlideEdits {
  constructor(private readonly editor: Editor) {}

  canChange(index: number): boolean {
    return this.findItem(index) !== null;
  }

  add(component: Component | null, title: string): Promise<void> {
    return this.editor.edits.run(async () => {
      const found = this.findEditable(this.editor.position.slideIndex);
      if (found !== null) {
        await this.change(
          () => api.addSlide({ after: found.item, component: component?.id ?? null, title }),
          1,
          found.startIndex + found.count,
        );
      }
    });
  }

  duplicate(): Promise<void> {
    return this.editor.edits.run(async () => {
      const found = this.findEditable(this.editor.position.slideIndex);
      if (found !== null) {
        await this.change(
          () => api.duplicateSlide(found.item),
          found.count,
          found.startIndex + found.count,
        );
      }
    });
  }

  remove(): Promise<void> {
    return this.editor.edits.run(async () => {
      const found = this.findEditable(this.editor.position.slideIndex);
      if (found !== null && this.editor.session?.presentation.slides.length === found.count) {
        this.editor.messages.showNote("A presentation needs at least one slide.");
      } else if (found !== null) {
        const slideIndex = Math.max(found.startIndex - 1, 0);
        await this.change(() => api.removeItems([found.item], true), -found.count, slideIndex);
      }
    });
  }

  move(from: number, to: number): Promise<void> {
    return this.editor.edits.run(async () => {
      const found = this.findEditable(from);
      const target = this.findEditable(to);
      if (found === null || target === null) {
        return;
      }
      if (found.item.list !== target.item.list || found.item.index === target.item.index) {
        this.editor.messages.showNote(
          "These slides are created separately in the code, so they can’t be reordered.",
        );
        return;
      }
      const slideIndex =
        to > from ? target.startIndex + target.count - found.count : target.startIndex;
      await this.change(() => api.moveItem(found.item, target.item.index), 0, slideIndex);
    });
  }

  private findItem(index: number): FoundItem | null {
    const { session } = this.editor;
    return session && findItem(session.runtime, session.presentation.slides, index);
  }

  /** Finds the code for a slide, or explains that there isn't any that can be changed. */
  private findEditable(index: number): FoundItem | null {
    const found = this.findItem(index);
    if (found === null) {
      this.editor.messages.showNote("The code for the list of slides cannot be edited visually.");
    }
    return found;
  }

  /** Changes how many slides there are, and then shows one of them. */
  private async change(
    request: () => Promise<HistoryState>,
    countChange: number,
    slideIndex: number,
  ): Promise<void> {
    const count = this.editor.session!.presentation.slides.length + countChange;
    await this.editor.edits.send(request, {
      isCorrect: ({ presentation }) => presentation.slides.length === count,
      position: { slideIndex, buildIndex: 0 },
      selection: [],
    });
  }
}
