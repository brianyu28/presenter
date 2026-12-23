import type { HistoryState } from "../../shared/protocol";
import { api, StaleCodeError } from "../api";
import type { Editor } from "../editor";
import type { ObjectPath } from "./objects";
import type { Session } from "./PresentationFrame";

/** What an edit should do to the presentation, once it reloads. */
interface ExpectedResult {
  /** Whether the presentation is how the edit was meant to make it */
  readonly isCorrect: (session: Session) => boolean;
  /** Why the edit could have gone wrong, to say if it's undone because of that */
  readonly failure?: string;
  /** What to show once the edit is finished, if it's not what was there before */
  readonly position?: { readonly slideIndex: number; readonly buildIndex: number };
  readonly selection?: readonly ObjectPath[];
  /** Which part of the build to select, starting from zero */
  readonly partIndex?: number | null;
}

/** An edit that has been made, and that should take effect once the presentation reloads. */
interface PendingEdit extends ExpectedResult {
  finish(didSucceed: boolean): void;
}

type Action = () => Promise<unknown> | void;

interface ActionOptions {
  /**
   * What an action is for, if only the last one matters, like the value of a property. It replaces
   * the one before it if they're for the same thing and that one hasn't started.
   */
  readonly key?: string;
  /** Whether the action still makes sense when the presentation doesn't load, like undoing */
  readonly canRunWithoutPresentation?: boolean;
}

interface QueuedAction extends ActionOptions {
  readonly action: Action;
  readonly finish: () => void;
}

/** How long to wait for another reload if an edit doesn't look right, since some are for older code. */
const RECHECK_DELAY = 500;
/** How long to wait for an edit to make the presentation start reloading, in milliseconds */
const RELOAD_START_TIMEOUT = 10_000;

/**
 * Makes sure that only one thing changes the presentation at a time.
 *
 * Each edit changes the code, and then the presentation's page reloads with it. Everything that the
 * editor knows about the code is out of date until then, so anything that depends on it goes through
 * `run`, which waits for its turn. An action needs to look at what's selected and showing once it
 * starts, rather than when it's added, since both could be different objects by then.
 */
export class EditQueue {
  private readonly queue: QueuedAction[] = [];
  private isRunning = false;
  private pending: PendingEdit | null = null;
  /** The edit that's being undone because it went wrong, which only has to be undone once */
  private undoing: PendingEdit | null = null;

  private readonly beforeRunHooks: (() => void)[] = [];

  constructor(private readonly editor: Editor) {}

  /** Whether something is changing the code, or the presentation hasn't loaded with a change yet. */
  private get pendingEdit(): PendingEdit | null {
    return this.pending;
  }

  /**
   * Notes the edit that the presentation is reloading because of. Lists that act on where objects
   * are, like the layers, can't be used until then, since those places could change.
   */
  private setPendingEdit(edit: PendingEdit | null): void {
    this.pending = edit;
    document.body.classList.toggle("saving-edit", edit !== null);
  }

  get isBusy(): boolean {
    return this.isRunning || !this.editor.frame.isReady;
  }

  /** Whether there's more to do after what's happening now. */
  get hasNext(): boolean {
    return this.queue.length > 0;
  }

  /**
   * Does something as soon as nothing else is changing the presentation, which is straight away if
   * nothing is. An action can make several edits, one after another, but shouldn't call this itself.
   */
  /**
   * Calls a function before each action is queued, like to save a movement from the arrow keys, so
   * that whatever comes next happens to the object where it was moved to.
   */
  beforeRun(hook: () => void): void {
    this.beforeRunHooks.push(hook);
  }

  run(action: Action, options: ActionOptions = {}): Promise<void> {
    this.beforeRunHooks.forEach((hook) => hook());
    return new Promise((finish) => {
      const previous = this.queue.at(-1);
      if (options.key !== undefined && previous?.key === options.key) {
        this.queue.pop();
        previous.finish();
      }
      this.queue.push({ ...options, action, finish });
      if (!this.isRunning) {
        void this.runAll();
      }
    });
  }

  private async runAll(): Promise<void> {
    this.isRunning = true;
    for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
      try {
        await this.runAction(next);
      } catch (error) {
        this.editor.messages.showError(error);
        this.clear();
      }
      next.finish();
    }
    this.isRunning = false;
  }

  private async runAction({ action, canRunWithoutPresentation }: QueuedAction): Promise<void> {
    const { frame } = this.editor;
    if (canRunWithoutPresentation !== true && !frame.isReady && !(await frame.waitUntilReady())) {
      this.clear();
      return;
    }
    try {
      await action();
    } catch (error) {
      if (!(error instanceof StaleCodeError)) {
        throw error;
      }
      // Something else has changed the code, so this is planned again once that has loaded
      if (await frame.waitForReload()) {
        await action();
      } else {
        this.editor.messages.showNote(
          "The code changed, and the presentation didn’t load after that, so that wasn’t done.",
        );
      }
    }
  }

  /**
   * Forgets what hasn't started, since it was meant for how the presentation would have been.
   * Undoing still makes sense, and can be what gets the presentation to load again.
   */
  private clear(): void {
    for (const action of this.queue.splice(0)) {
      if (action.canRunWithoutPresentation) {
        this.queue.push(action);
      } else {
        action.finish();
      }
    }
  }

  /**
   * Makes an edit and waits for the presentation to reload with it, as part of an action. Returns
   * whether it changed anything and had the right effect. If it had a different one, it's undone.
   */
  async send(request: () => Promise<HistoryState>, expected: ExpectedResult): Promise<boolean> {
    const { agents, messages, propertiesPanel, playback, preview } = this.editor;
    if (agents.isLocked()) {
      preview.clear();
      return false;
    }
    playback.stop();
    messages.hideMessage();
    messages.hideNote();

    // The presentation could reload before the request finishes
    const result = new Promise<boolean>((resolve) => {
      const pendingEdit: PendingEdit = {
        ...expected,
        finish: (didSucceed) => {
          window.clearTimeout(timeout);
          if (this.pendingEdit === pendingEdit) {
            this.setPendingEdit(null);
          }
          resolve(didSucceed);
        },
      };
      const timeout = window.setTimeout(() => {
        // Once it has started, the edit is finished when it loads, or undone if it doesn't
        if (this.editor.session === null) {
          return;
        }
        pendingEdit.finish(false);
        messages.showMessage("The code was changed, but the presentation hasn’t reloaded.");
      }, RELOAD_START_TIMEOUT);
      this.setPendingEdit(pendingEdit);
    });

    let history: HistoryState;
    try {
      history = await request();
    } catch (error) {
      this.pendingEdit?.finish(false);
      preview.clear();
      void propertiesPanel.update();
      throw error;
    }
    this.editor.history.show(history);
    if (!history.didChange) {
      this.pendingEdit?.finish(false);
      preview.clear();
      void propertiesPanel.update();
    } else if (history.note !== undefined) {
      messages.showNote(history.note);
    }
    return result;
  }

  /**
   * Changes the code in a way that doesn't need checking, like code that was typed or undoing, as
   * part of an action. Waits for the presentation to reload if it changed anything.
   */
  async save<T extends { history: HistoryState | null }>(
    request: () => Promise<T>,
  ): Promise<T | null> {
    const { agents, frame, messages } = this.editor;
    if (agents.isLocked()) {
      return null;
    }
    messages.hideNote();
    const result = await request();
    if (result.history !== null) {
      this.editor.history.show(result.history);
      if (result.history.didChange) {
        frame.expectReload();
        await frame.waitForReload();
      }
    }
    return result;
  }

  /** Returns what to show after a reload because of the edit that caused it, if it worked. */
  getResult(session: Session): Omit<ExpectedResult, "isCorrect"> {
    const { pendingEdit } = this;
    if (pendingEdit !== null && isCorrect(pendingEdit, session)) {
      return pendingEdit;
    }
    const slideIndex = this.editor.history.takeChangedSlide(session);
    return slideIndex === null
      ? {}
      : { position: { slideIndex, buildIndex: 0 }, selection: [], partIndex: null };
  }

  /** Finishes the edit that caused a reload, or undoes it if it didn't work. */
  finishEdit(session: Session): void {
    const { pendingEdit } = this;
    if (pendingEdit !== null && isCorrect(pendingEdit, session)) {
      pendingEdit.finish(true);
    } else if (pendingEdit !== null) {
      this.undoEdit(
        pendingEdit.failure ??
          "That edit didn’t have the right effect on the slide, so it was undone.",
      );
    }
  }

  /**
   * Undoes an edit that went wrong, unless it's because the presentation hasn't finished loading.
   * Returns whether there's an edit to undo.
   */
  undoEdit(message: string): boolean {
    const { pendingEdit } = this;
    const { session } = this.editor;
    if (pendingEdit === null) {
      return false;
    }
    window.setTimeout(async () => {
      if (
        this.editor.session !== session ||
        this.pendingEdit !== pendingEdit ||
        this.undoing === pendingEdit
      ) {
        return;
      }
      this.undoing = pendingEdit;
      this.clear();
      try {
        this.editor.history.show(await api.undo());
        this.editor.frame.expectReload();
        this.editor.messages.showMessage(message, true, true);
      } catch (error) {
        this.editor.messages.showError(error);
      }
      pendingEdit.finish(false);
    }, RECHECK_DELAY);
    return true;
  }
}

/** Whether an edit did what it should have, which it didn't if checking that fails. */
function isCorrect({ isCorrect }: ExpectedResult, session: Session): boolean {
  try {
    return isCorrect(session);
  } catch (error) {
    console.warn(error);
    return false;
  }
}
