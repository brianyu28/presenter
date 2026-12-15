import type { Editor } from "../editor";

/** How long to wait for more arrow keys before saving a movement. */
const NUDGE_DELAY = 350;

/** Moves the selected objects with the arrow keys, saving once the keys stop for a moment. */
export class Nudging {
  /** How far the arrow keys have moved the selected objects, until it's saved */
  private movement = new DOMPoint(0, 0);
  private timeout: number | null = null;

  constructor(private readonly editor: Editor) {}

  start(): void {
    // Anything else waits for a movement to be saved first
    this.editor.edits.beforeRun(() => this.finish());
  }

  /** Whether arrow keys have moved something that hasn't been saved yet. */
  get isActive(): boolean {
    return this.timeout !== null && this.editor.dragging.isActive;
  }

  /** Moves the selected objects a little, saving it once there haven't been more for a while. */
  nudge(x: number, y: number): void {
    const { edits } = this.editor;
    if (edits.isBusy) {
      void edits.run(() => this.nudgeNow(x, y));
    } else {
      this.nudgeNow(x, y);
    }
  }

  /** Saves a movement from the arrow keys, if there is one. */
  finish(): void {
    if (this.isActive) {
      this.stop();
      this.editor.dragging.finish();
    }
  }

  /** Puts the objects back to where they are in the code. */
  cancel(): void {
    if (this.isActive) {
      this.stop();
      this.editor.dragging.cancel();
    }
  }

  private nudgeNow(x: number, y: number): void {
    const { agents, dragging, playback, selection } = this.editor;
    if (selection.main === null || agents.isLocked()) {
      return;
    }
    playback.stop();
    if (!this.isActive) {
      if (dragging.isActive || !dragging.begin(null, { x: 0, y: 0 })) {
        return;
      }
      this.movement = new DOMPoint(0, 0);
    }
    this.movement.x += x;
    this.movement.y += y;
    this.stop();
    dragging.moveBy(DOMPoint.fromPoint(this.movement));
    // Moving cancels the drag if the object is locked
    if (dragging.isActive) {
      this.timeout = window.setTimeout(() => this.finish(), NUDGE_DELAY);
    }
  }

  private stop(): void {
    window.clearTimeout(this.timeout ?? undefined);
    this.timeout = null;
  }
}
