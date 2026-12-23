import { ChangedFile, SavedTurn, TurnChange } from "../../shared/protocol";
import { getDiff, getHunks } from "./diff";
import { Child, createElement } from "../interface/dom";

import { renderMarkdown } from "./markdown";
import { createTime } from "./relativeTime";

export interface TurnProps {
  readonly onUndo: (turn: Turn) => void;
  /** Makes the changes to settings files again that were taken away after the turn */
  readonly onBringBack: (turn: Turn) => void;
}

/** Something that an agent did, like reading a file or running a command, and how long it took. */
interface Step {
  readonly text: string;
  /** The command that it ran, or what it searched for */
  readonly detail: string | null;
  readonly start: number;
  end: number | null;
}

/** How long a step goes on before it says how long it's taken, in seconds */
const SHOW_TIME_AFTER = 3;
const INTERRUPTED_STATUS =
  "Interrupted when the page closed, so what it changed isn’t listed here. ⌘Z puts it back, as long as nothing else has changed since.";

/** A message to an agent, and everything that it says and does because of it. */
export class Turn {
  private reply = "";
  private statusText = "";
  private statusActions: Child[] = [];
  /** What the turn changed, until it's forgotten */
  changes: TurnChange[] = [];
  /** Changes to settings files that were taken away after it, until they're brought back */
  putBack: TurnChange[] = [];
  /** Which files it changed, which is kept after that */
  files: ChangedFile[] = [];
  isUndone = false;
  /** Small pictures of the slide before and after the agent changed it */
  beforeImage: string | null = null;
  afterImage: string | null = null;
  private readonly replyText = createElement("div", { className: "reply" });
  private readonly changesElement = createElement("div", {
    className: "turn-changes",
    hidden: true,
  });
  private readonly status = createElement("p", { className: "status", role: "status" });
  private steps: Step[] = [];
  private readonly stepsElement = createElement("details", {
    className: "turn-steps",
    hidden: true,
  });
  private stepTimer: number | undefined;
  readonly element: HTMLElement;
  readonly time: number;

  constructor(
    readonly prompt: string,
    readonly place: string,
    private readonly props: TurnProps,
    time = Date.now(),
  ) {
    this.time = time;
    this.element = createElement("li", {}, [
      createElement("div", { className: "request" }, [
        createElement("p", {}, [prompt]),
        createElement("small", {}, [place !== "" && `${place} · `, createTime(time)]),
      ]),
      this.replyText,
      this.changesElement,
      this.stepsElement,
      this.status,
    ]);
  }

  static fromSaved(saved: SavedTurn, props: TurnProps): Turn {
    const turn = new Turn(saved.prompt, saved.place, props, saved.time);
    turn.addText(saved.reply);
    turn.changes = saved.changes;
    turn.putBack = saved.putBack ?? [];
    turn.files = saved.files ?? saved.changes.map(getChangedFile);
    turn.isUndone = saved.isUndone;
    turn.beforeImage = saved.before;
    turn.afterImage = saved.after;
    turn.showChanges();
    turn.setStatus(saved.status);
    return turn;
  }

  toSaved(): SavedTurn {
    return {
      prompt: this.prompt,
      place: this.place,
      reply: this.reply,
      // A turn that's saved while it's still working only stays that way if the page closes
      status: this.isWorking ? INTERRUPTED_STATUS : this.statusText,
      changes: this.changes,
      putBack: this.putBack,
      files: this.files,
      isUndone: this.isUndone,
      before: this.beforeImage,
      after: this.afterImage,
      time: this.time,
    };
  }

  addText(text: string): void {
    this.reply += text;
    renderMarkdown(this.replyText, this.reply.trim());
  }

  /**
   * Shows what the agent has started to do, with how long it's taking, and adds it to the steps
   * that it took.
   */
  startStep(text: string, detail: string | null = null): void {
    const now = Date.now();
    const last = this.steps.at(-1);
    if (last?.end === null && last.text === text && last.detail === detail) {
      return;
    }
    if (last?.end === null) {
      last.end = now;
    }
    this.steps.push({ text, detail, start: now, end: null });
    this.showSteps();
    this.showCurrentStep();
    this.stepTimer ??= window.setInterval(() => this.showCurrentStep(), 1000);
  }

  private showCurrentStep(): void {
    const step = this.steps.at(-1);
    if (step === undefined) {
      return;
    }
    const seconds = (Date.now() - step.start) / 1000;
    const time = seconds >= SHOW_TIME_AFTER ? ` ${formatDuration(seconds)}` : "";
    this.statusText = `${step.text}…`;
    this.statusActions = [];
    this.showStatus(`${step.text}…${time}`, step.detail);
  }

  /** Lists the steps that have finished, which can be opened to see what took the time. */
  private showSteps(): void {
    const finished = this.steps.filter(({ end }) => end !== null);
    this.stepsElement.hidden = finished.length === 0;
    if (finished.length === 0) {
      return;
    }
    const total = (finished.at(-1)!.end! - this.steps[0]!.start) / 1000;
    const wasOpen = this.stepsElement.open;
    this.stepsElement.replaceChildren(
      createElement("summary", {}, [
        `${finished.length} ${finished.length === 1 ? "step" : "steps"} · ${formatDuration(total)}`,
      ]),
      createElement(
        "ol",
        {},
        finished.map(({ detail, end, start, text }) =>
          createElement("li", {}, [
            createElement("span", {}, [text]),
            createElement("small", {}, [formatDuration((end! - start) / 1000)]),
            detail !== null && createElement("code", { title: detail }, [detail]),
          ]),
        ),
      ),
    );
    this.stepsElement.open = wasOpen;
  }

  /** Finishes the last step, once the agent has stopped. */
  private finishSteps(): void {
    window.clearInterval(this.stepTimer);
    this.stepTimer = undefined;
    const last = this.steps.at(-1);
    if (last?.end === null) {
      last.end = Date.now();
      this.showSteps();
    }
  }

  /** Shows what's said about the turn, with an undo button if it changed anything. */
  setStatus(text: string, ...actions: Child[]): void {
    this.finishSteps();
    this.statusText = text;
    this.statusActions = actions;
    this.showStatus(text, null, ...actions);
  }

  private showStatus(text: string, detail: string | null, ...actions: Child[]): void {
    const canUndo = this.changes.length > 0 && !this.isUndone;
    this.status.replaceChildren(
      createElement("span", {}, [text]),
      ...(detail === null ? [] : [createElement("code", { title: detail }, [detail])]),
      ...createElement("span", {}, [
        ...actions,
        this.putBack.length > 0 &&
          createElement(
            "button",
            {
              title: `Change ${this.putBack.map(({ file }) => file).join(", ")} again`,
              onclick: () => this.props.onBringBack(this),
            },
            ["Bring back settings"],
          ),
        canUndo &&
          createElement(
            "button",
            {
              title: "Put the files back the way that they were before this",
              onclick: () => this.props.onUndo(this),
            },
            ["Undo"],
          ),
      ]).childNodes,
    );
  }

  /** Takes away anything that could be done about this besides undoing it. */
  removeActions(): void {
    if (!this.isWorking) {
      this.setStatus(this.statusText);
    }
  }

  setChanges(changes: TurnChange[]): void {
    this.changes = changes;
    this.files = changes.map(getChangedFile);
  }

  /** Whether the agent is still working on this */
  get isWorking(): boolean {
    return this.steps.at(-1)?.end === null;
  }

  /** Keeps only which files changed, so this can't be undone any more. */
  forgetChanges(): void {
    if (
      this.isWorking ||
      (this.changes.length === 0 &&
        this.putBack.length === 0 &&
        this.beforeImage === null &&
        this.afterImage === null)
    ) {
      return;
    }
    this.changes = [];
    this.putBack = [];
    this.beforeImage = null;
    this.afterImage = null;
    this.showChanges();
    this.setStatus(this.statusText, ...this.statusActions);
  }

  /** Shows pictures of the slide before and after, and what changed in each file. */
  showChanges(): void {
    const { afterImage, beforeImage, changes, files } = this;
    this.changesElement.hidden = files.length === 0;
    this.changesElement.classList.toggle("undone", this.isUndone);
    const pictures =
      afterImage === null || beforeImage === afterImage
        ? null
        : createElement("div", { className: "turn-pictures" }, [
            beforeImage !== null && createElement("img", { src: beforeImage, alt: "Before" }),
            beforeImage !== null && createElement("span", { ariaHidden: "true" }, ["→"]),
            createElement("img", { src: afterImage, alt: "After" }),
          ]);
    this.changesElement.replaceChildren(
      ...[pictures].filter((child) => child !== null),
      createElement(
        "ul",
        { className: "turn-files" },
        files.map((file) =>
          createFileChange(file, changes.find((change) => change.file === file.file) ?? null),
        ),
      ),
    );
  }
}

/** Counts how much of a file changed. */
function getChangedFile({ after, before, encoding, file }: TurnChange): ChangedFile {
  const label =
    before === null
      ? "Added"
      : after === null
        ? "Removed"
        : encoding === "base64"
          ? "Changed"
          : null;
  if (label !== null) {
    return { file, label, added: 0, removed: 0 };
  }
  const lines = getDiff(before ?? "", after ?? "");
  return {
    file,
    label,
    added: lines.filter(({ type }) => type === "added").length,
    removed: lines.filter(({ type }) => type === "removed").length,
  };
}

/**
 * Shows how many lines of a file changed, which opens to show the lines themselves while what
 * changed is still known.
 */
function createFileChange(
  { added, file, label, removed }: ChangedFile,
  change: TurnChange | null,
): HTMLElement {
  const name = file.split("/").at(-1) ?? file;
  const counts = createElement(
    "span",
    { className: "file-counts" },
    label !== null
      ? [label]
      : [
          createElement("span", { className: "added" }, [`+${added}`]),
          " ",
          createElement("span", { className: "removed" }, [`−${removed}`]),
        ],
  );
  if (label !== null || change === null || change.encoding === "base64") {
    return createElement("li", {}, [
      createElement("div", { className: "file-row", title: file }, [
        createElement("span", { className: "file-name" }, [name]),
        counts,
      ]),
    ]);
  }
  const lines = getDiff(change.before ?? "", change.after ?? "");
  const diff = createElement(
    "pre",
    { className: "diff" },
    getHunks(lines).map((line) =>
      line === null
        ? createElement("span", { className: "gap" }, ["⋯\n"])
        : createElement("span", { className: line.type }, [
            `${line.type === "added" ? "+" : line.type === "removed" ? "−" : " "} ${line.text}\n`,
          ]),
    ),
  );
  return createElement("li", {}, [
    createElement("details", {}, [
      createElement("summary", { title: file }, [
        createElement("span", { className: "file-name" }, [name]),
        counts,
      ]),
      diff,
    ]),
  ]);
}

/** Says how long something took, like "8s" or "1m 20s". */
function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${whole % 60}s`;
}
