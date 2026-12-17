/** How often the line is drawn again, in milliseconds, so that it doesn't flicker */
const REDRAW_INTERVAL = 100;
/** How many characters wide the bar is */
const BAR_WIDTH = 24;

/**
 * Shows how much of an export is done, on one line of the terminal that's drawn again as it goes,
 * like `Frames ████████░░░░ 412/1200 34% · 41 fps · 19s left`. When the output isn't a terminal,
 * like in a log file, it writes a line every tenth of the way instead.
 */
export class Progress {
  private count = 0;
  /** When the first frame was done, since getting ready to draw them can take a while */
  private firstTime: number | null = null;
  private lastDrawTime = 0;
  private lastLoggedTenth = 0;
  /** Whether a message is shown instead, which the bar doesn't replace */
  private isShowingStatus = false;
  private readonly isTerminal = process.stderr.isTTY === true;

  constructor(
    private readonly label: string,
    private readonly total: number,
  ) {
    this.draw();
  }

  /** Counts a frame as done. */
  advance(): void {
    this.count++;
    const now = performance.now();
    this.firstTime ??= now;
    if (this.isShowingStatus) {
      return;
    }
    if (this.isTerminal) {
      if (now - this.lastDrawTime >= REDRAW_INTERVAL || this.count === this.total) {
        this.draw();
      }
      return;
    }
    const tenth = Math.floor((this.count / Math.max(this.total, 1)) * 10);
    if (tenth > this.lastLoggedTenth) {
      this.lastLoggedTenth = tenth;
      console.error(this.getText());
    }
  }

  /** Shows a message on the line instead, like for what happens after the last frame. */
  showStatus(status: string): void {
    this.isShowingStatus = true;
    if (this.isTerminal) {
      process.stderr.write(`\r\x1b[2K${status}`);
    } else {
      console.error(status);
    }
  }

  /** Clears the line, so that what's written next starts at the beginning of it. */
  finish(): void {
    if (this.isTerminal) {
      process.stderr.write("\r\x1b[2K");
    }
  }

  private draw(): void {
    this.lastDrawTime = performance.now();
    if (this.isTerminal) {
      // The line is cut short to fit, since one that wraps can't be drawn over
      const width = process.stderr.columns || 80;
      process.stderr.write(`\r\x1b[2K${this.getText().slice(0, width - 1)}`);
    }
  }

  private getText(): string {
    const { count, total } = this;
    const fraction = total === 0 ? 1 : Math.min(count / total, 1);
    const filled = Math.round(fraction * BAR_WIDTH);
    const bar = "█".repeat(filled) + "░".repeat(BAR_WIDTH - filled);
    const parts = [`${this.label} ${bar} ${count}/${total} ${Math.floor(fraction * 100)}%`];
    const seconds = this.firstTime === null ? 0 : (performance.now() - this.firstTime) / 1000;
    // The rate is only shown once there's enough to go on
    if (count > 1 && seconds >= 1) {
      const rate = (count - 1) / seconds;
      parts.push(`${rate >= 10 ? Math.round(rate) : rate.toFixed(1)} fps`);
      if (count < total) {
        parts.push(`${getDurationText((total - count) / rate)} left`);
      }
    }
    return parts.join(" · ");
  }
}

/** Writes a number of seconds like `45s` or `3m 05s`. */
function getDurationText(seconds: number): string {
  const rounded = Math.ceil(seconds);
  if (rounded < 60) {
    return `${rounded}s`;
  }
  const minutes = Math.floor(rounded / 60);
  return `${minutes}m ${String(rounded % 60).padStart(2, "0")}s`;
}
