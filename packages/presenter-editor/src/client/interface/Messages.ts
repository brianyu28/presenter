import { Child, createElement } from "./dom";

/** How long to show a note about an edit for, in milliseconds */
const NOTE_DURATION = 10_000;

/** Says what's going on, at the bottom of the slide. */
export class Messages {
  /** Says something that matters until it's dismissed, like that there's a problem */
  readonly message = createElement("div", { className: "message", hidden: true });
  /** Says what an edit did, which can be ignored */
  readonly note = createElement("div", { className: "message note", hidden: true });
  private noteTimeout = 0;
  /** Whether the message is still worth reading once the presentation has reloaded */
  private shouldStay = false;

  showMessage(
    text: string | Node,
    canDismiss = false,
    shouldStay = false,
    ...actions: Child[]
  ): void {
    this.shouldStay = shouldStay;
    this.message.classList.toggle("loading", typeof text === "string" && text.endsWith("…"));
    const buttons = [
      ...actions,
      canDismiss && createElement("button", { onclick: () => this.hideMessage() }, ["Dismiss"]),
    ];
    this.message.replaceChildren(
      text,
      // Buttons for actions go on a line of their own, below what the message says
      ...(actions.length > 0
        ? [createElement("div", { className: "message-actions" }, buttons)]
        : createElement("div", {}, buttons).childNodes),
    );
    this.message.hidden = false;
  }

  /** Says that something is loading, unless there's a message that matters more. */
  showLoading(text: string): void {
    if (this.message.hidden) {
      this.showMessage(text);
    }
  }

  showError(error: unknown): void {
    this.showMessage(error instanceof Error ? error.message : String(error), true);
  }

  /** Shows something that doesn't need a response, so goes away by itself. */
  showNote(text: string, ...actions: Child[]): void {
    this.note.replaceChildren(...createElement("div", {}, [text, ...actions]).childNodes);
    this.note.title = "";
    this.note.hidden = false;
    window.clearTimeout(this.noteTimeout);
    this.noteTimeout = window.setTimeout(() => this.hideNote(), NOTE_DURATION);
  }

  /** Adds details to a note, which show when the pointer is over it. */
  describeNote(title: string): void {
    this.note.title = title;
  }

  hideNote(): void {
    this.note.hidden = true;
  }

  hideMessage(): void {
    this.message.hidden = true;
  }

  /** Hides a message that was about loading the presentation, now that it has. */
  onReady(): void {
    if (!this.shouldStay) {
      this.hideMessage();
    }
    this.shouldStay = false;
  }
}
