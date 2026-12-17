import { createElement } from "../interface/dom";
import { getTimeText } from "./animations";

/** Part of a slide's time, in milliseconds since its first build started. */
export interface TimeRange {
  readonly start: number;
  readonly end: number;
}

/** The shortest time that the timeline shows, so that short animations aren't stretched out. */
export const MINIMUM_SPAN = 1500;
/** How much each press of the zoom buttons zooms in or out */
export const ZOOM_STEP = 1.6;
/** The shortest time that the timeline can be zoomed in to show, in milliseconds */
const MINIMUM_VIEW = 400;
const TICK_STEPS = [100, 250, 500, 1000, 2000, 5000, 10_000, 30_000, 60_000];
const MAX_TICK_COUNT = 8;

/**
 * Which part of the timeline is showing, which is all of it unless it's zoomed in, and where times
 * are across it.
 */
export class TimelineView {
  /** How long the timeline is, in milliseconds */
  private span = MINIMUM_SPAN;
  /** The part that's showing while it's zoomed in, or null to show all of it */
  private zoomed: TimeRange | null = null;
  /** The frame that the timeline is drawn again in, after it's zoomed or moved along */
  private frame: number | null = null;

  constructor(
    /** What times are measured across */
    private readonly ruler: HTMLElement,
    /** Draws the timeline again */
    private readonly onChange: () => void,
  ) {}

  get isZoomed(): boolean {
    return this.zoomed !== null;
  }

  /** Returns the part of the timeline that's showing. */
  get(): TimeRange {
    return this.zoomed ?? { start: 0, end: this.span };
  }

  /** Changes how long the timeline is, keeping what's showing within it. */
  setSpan(span: number): void {
    this.span = span;
    this.zoomed = this.limit(this.zoomed);
  }

  /** Shows all of the timeline, like for another slide, without drawing it again. */
  reset(): void {
    this.zoomed = null;
  }

  /** Where a time is across the timeline, which is outside of it when it's zoomed in. */
  getPosition(time: number): string {
    const { end, start } = this.get();
    return `${((time - start) / (end - start)) * 100}%`;
  }

  /** How much of the timeline's width a length of time takes up. */
  getWidth(length: number): string {
    const { end, start } = this.get();
    return `${(length / (end - start)) * 100}%`;
  }

  /** Returns the time at a point on the screen, which is within the timeline. */
  getTimeAt(clientX: number): number {
    const { left, width } = this.ruler.getBoundingClientRect();
    const { end, start } = this.get();
    const time = start + ((clientX - left) / Math.max(width, 1)) * (end - start);
    return Math.max(0, Math.min(time, this.span));
  }

  /** How many milliseconds each pixel of the timeline is. */
  getScale(): number {
    const { end, start } = this.get();
    return (end - start) / Math.max(this.ruler.getBoundingClientRect().width, 1);
  }

  /**
   * Shows part of the timeline, or all of it if that's null. It's drawn again before the next
   * frame, once however many changes there are until then, like while pinching.
   */
  set(view: TimeRange | null): void {
    this.zoomed = this.limit(view);
    this.frame ??= window.requestAnimationFrame(() => {
      this.frame = null;
      this.onChange();
    });
  }

  /** Keeps part of the timeline within it, or returns null if that's all of it. */
  private limit(view: TimeRange | null): TimeRange | null {
    if (view === null) {
      return null;
    }
    const length = Math.max(MINIMUM_VIEW, view.end - view.start);
    if (length >= this.span) {
      return null;
    }
    const start = Math.max(0, Math.min(view.start, this.span - length));
    return { start, end: start + length };
  }

  /** Zooms in or out by a factor, around a time if it's showing, or else around the middle. */
  zoom(factor: number, around: number | null): void {
    const { end, start } = this.get();
    const anchor = around !== null && around >= start && around <= end ? around : (start + end) / 2;
    const length = Math.max(MINIMUM_VIEW, Math.min(this.span, (end - start) * factor));
    const newStart = anchor - ((anchor - start) / (end - start)) * length;
    this.set({ start: newStart, end: newStart + length });
  }

  /** Pinching, or scrolling with ⌘ or Control, zooms, and scrolling sideways moves along. */
  onWheel(event: WheelEvent): void {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      // Pinching on a trackpad comes as small steps with Control held down
      this.zoom(Math.exp(event.deltaY * 0.01), this.getTimeAt(event.clientX));
    } else if (
      this.zoomed !== null &&
      (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))
    ) {
      event.preventDefault();
      const distance = (event.shiftKey ? event.deltaY : event.deltaX) * this.getScale();
      this.set({ start: this.zoomed.start + distance, end: this.zoomed.end + distance });
    }
  }

  /** While zoomed in, moves along a page at a time to show a time, like where the playhead is. */
  follow(time: number): void {
    const { end, start } = this.get();
    if (this.zoomed === null || (time >= start && time <= end)) {
      return;
    }
    const length = end - start;
    const next = this.limit({ start: time - length * 0.1, end: time + length * 0.9 });
    // A time past the end of the timeline can't be shown any better
    if (next?.start !== start || next.end !== end) {
      this.set(next);
    }
  }

  /** Creates labels along the ruler, at round times. */
  createTicks(): HTMLElement[] {
    const { end, start } = this.get();
    const step =
      TICK_STEPS.find((candidate) => (end - start) / candidate <= MAX_TICK_COUNT) ??
      TICK_STEPS.at(-1)!;
    const first = Math.ceil(start / step);
    const times = Array.from(
      { length: Math.floor(end / step) - first + 1 },
      (_, i) => (first + i) * step,
    );
    return times.map((time) => {
      const tick = createElement("span", {}, [getTimeText(time)]);
      tick.style.left = this.getPosition(time);
      return tick;
    });
  }
}
