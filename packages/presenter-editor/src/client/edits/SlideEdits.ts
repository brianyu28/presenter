import type { Slide } from "presenter";

import type { Component, HistoryState } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { findItem, FoundItem } from "../session/lists";
import { getOwnDuration, getSlideDuration } from "../animation/video";

/** How long a new slide in a video lasts, in milliseconds */
const NEW_SLIDE_DURATION = 5000;

/** Changes which slides there are, and their order. */
export class SlideEdits {
  constructor(private readonly editor: Editor) {}

  canChange(index: number): boolean {
    return this.getSource(index) === undefined && this.findItem(index) !== null;
  }

  add(component: Component | null, title: string): Promise<void> {
    return this.editor.edits.run(async () => {
      const found = this.findEditable(this.editor.position.slideIndex);
      if (found !== null) {
        await this.change(
          () =>
            api.addSlide({
              after: found.item,
              component: component?.id ?? null,
              title,
              // A slide in a video plays as the audio goes on, rather than one build at a time
              duration: this.editor.audio.isVideo ? NEW_SLIDE_DURATION : null,
            }),
          1,
          found.startIndex + found.count,
        );
      }
    });
  }

  /**
   * Changes how long the current slide lasts in a video, which moves the slides after it. To keep
   * them where they are, the next slide changes by the opposite amount. Slides without a duration
   * in their code, which last as long as their builds, get one.
   */
  changeDuration(duration: number, keepLaterSlides: boolean): Promise<void> {
    return this.editor.edits.run(async () => {
      const { messages, position, session } = this.editor;
      const slides = session?.presentation.slides ?? [];
      const slide = slides[position.slideIndex];
      if (slide === undefined) {
        return;
      }
      const previous = getSlideDuration(session!.presentation, position.slideIndex);
      if (!(await this.setDuration(position.slideIndex, duration))) {
        return;
      }
      const next = slides[position.slideIndex + 1];
      if (keepLaterSlides && next !== undefined) {
        const nextDuration = getSlideDuration(session!.presentation, position.slideIndex + 1);
        const newDuration = nextDuration - (duration - previous);
        if (newDuration <= 0) {
          messages.showNote(
            "The next slide would be too short to keep the slides after it in place.",
          );
        } else {
          await this.setDuration(position.slideIndex + 1, newDuration);
        }
      }
    });
  }

  /** Sets a slide's duration in its code, and returns whether it could. */
  private async setDuration(slideIndex: number, duration: number): Promise<boolean> {
    const { edits, messages, session, source } = this.editor;
    const slide = session?.presentation.slides[slideIndex];
    if (slide === undefined) {
      return false;
    }
    const calls = await source.loadComponentCalls(await source.loadSlideCalls(slide));
    // The call that sets it already, or else the first that can
    const options = calls.flatMap((call) =>
      call.options.filter(({ name }) => name === "duration").map((option) => ({ call, option })),
    );
    const { call, option } = options.find(({ option }) => option.text !== null) ?? options[0] ?? {};
    if (call === undefined || option === undefined) {
      messages.showNote("This slide’s duration is set by other code, so change it there.");
      return false;
    }
    const value = Math.round(duration);
    return edits.send(() => api.setOption({ site: call.site, path: option.path, value }), {
      // What's on the screen stays, even when this is the next slide's duration
      isCorrect: ({ presentation }) => getOwnDuration(presentation.slides[slideIndex]!) === value,
    });
  }

  duplicate(): Promise<void> {
    return this.editor.edits.run(async () => {
      const found = this.findOwn(this.editor.position.slideIndex);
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
      const found = this.findOwn(this.editor.position.slideIndex);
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
      const found = this.findOwn(from);
      const target = found && this.findEditable(to);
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

  /** Returns where a slide is written, if that isn't in code. */
  private getSource(index: number): Slide["source"] {
    return this.editor.session?.presentation.slides[index]?.source;
  }

  /**
   * Finds the code for only this slide, or explains why it can't be changed. Slides from a file like
   * Markdown are added to the presentation all together, so the code is for the others too.
   */
  private findOwn(index: number): FoundItem | null {
    const source = this.getSource(index);
    if (source !== undefined) {
      this.editor.messages.showNote(`This slide is in ${source.file}, so change it there.`);
      return null;
    }
    return this.findEditable(index);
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
