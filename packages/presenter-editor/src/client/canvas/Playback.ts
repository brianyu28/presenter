import { getDuration } from "../animation/animations";
import type { Editor } from "../editor";

/** Plays the current build, or shows the slide partway through it. */
export class Playback {
  private frame: number | null = null;

  constructor(private readonly editor: Editor) {}

  get isPlaying(): boolean {
    return this.frame !== null;
  }

  /** Plays the current build from its beginning. */
  play(): void {
    this.stop();
    const { dragging, navigation, preview, session, slide } = this.editor;
    const duration = getDuration(slide?.animations[navigation.position.buildIndex - 1]);
    if (session === null || dragging.isActive || preview.isShowing || duration === 0) {
      return;
    }
    const startTime = performance.now();
    const showFrame = () => {
      const time = performance.now() - startTime;
      if (time >= duration) {
        this.stop();
        return;
      }
      this.frame = window.requestAnimationFrame(showFrame);
      this.showTime(time);
    };
    showFrame();
  }

  /** Stops playing, and shows the end of the build again. */
  stop(): void {
    if (this.isPlaying) {
      this.cancel();
      this.editor.refresh();
    }
  }

  /** Stops playing without drawing anything, for when something else is about to. */
  cancel(): void {
    window.cancelAnimationFrame(this.frame ?? 0);
    this.frame = null;
    this.editor.animationControls.timeline.showTime(null);
  }

  seek(time: number | null): void {
    if (this.editor.edits.isBusy) {
      return;
    }
    this.cancel();
    if (time === null) {
      this.editor.refresh();
    } else {
      this.showTime(time);
    }
  }

  /** Shows the slide partway through the current build. */
  private showTime(time: number): void {
    const { buildIndex, slideIndex } = this.editor.position;
    this.editor.session?.renderer.renderSlide(slideIndex, buildIndex, time);
    this.editor.animationControls.timeline.showTime(time);
    this.editor.overlay.hideSelection();
  }
}
