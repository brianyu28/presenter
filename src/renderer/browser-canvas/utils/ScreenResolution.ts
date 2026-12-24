import { Size } from "../../../types/Size";

/** Longest side to draw, in pixels, which is enough for 8K screens and that browsers can handle. */
const MAX_PIXELS = 8192;
/** How long each frame takes in an animation that's smooth, in milliseconds, on most screens. */
const SMOOTH_FRAME_TIME = 1000 / 60;
/** How many frames to time before checking whether an animation is too slow. */
const FRAMES_PER_CHECK = 6;
/** How many frames to time while nothing is moving, to find how often the screen updates. */
const FRAMES_PER_SCREEN = 10;

/**
 * Works out how many pixels to draw slides with, as canvas pixels per slide pixel: as many as the
 * screen shows, and fewer during an animation that can't keep up.
 */
export class ScreenResolution {
  /** For a slide that isn't moving */
  still = 1;
  /** How much of that the current animation is drawn with, across and down */
  private share = 1;

  /** How long the screen takes to update, which can be longer than an animation needs */
  private screenFrameTime = SMOOTH_FRAME_TIME;
  private frameId = 0;
  private lastFrameTime: number | null = null;
  private frameCount = 0;
  private slowFrameCount = 0;

  /** For a slide that's moving */
  get moving(): number {
    return this.still * this.share;
  }

  /** Matches the size that a canvas is shown at from now on, including on other screens. */
  follow(canvas: HTMLCanvasElement, size: Size, onChange: () => void, signal: AbortSignal): void {
    const fit = () => {
      this.timeScreen();
      // Whichever is larger, since it may be growing into place, or be in something that's scaled up
      const shownWidth = Math.max(canvas.offsetWidth, canvas.getBoundingClientRect().width);
      const width = Math.round(shownWidth * window.devicePixelRatio);
      const limit = MAX_PIXELS / Math.max(size.width, size.height);
      const resolution = Math.min(width / size.width, limit);
      const isChanged = resolution > 0 && resolution !== this.still;
      if (isChanged) {
        this.still = resolution;
      }
      return isChanged;
    };
    // Nothing is drawn yet, so there's nothing to draw again
    fit();

    const update = () => {
      if (fit()) {
        onChange();
      }
    };
    const observer = new ResizeObserver(update);
    observer.observe(canvas);
    // The number of pixels can also change by itself, when a window moves to another screen
    const watchPixelRatio = () => {
      const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      const onPixelRatio = () => {
        update();
        watchPixelRatio();
      };
      query.addEventListener("change", onPixelRatio, { once: true, signal });
    };
    watchPixelRatio();
    signal.addEventListener("abort", () => {
      observer.disconnect();
      cancelAnimationFrame(this.frameId);
    });
  }

  startAnimation(): void {
    this.share = 1;
    this.lastFrameTime = null;
    this.frameCount = 0;
    this.slowFrameCount = 0;
  }

  /** Times an animation's frames, to draw the next ones with fewer pixels if they're too slow. */
  addFrame(time: number): void {
    const slowFrameTime = Math.max(SMOOTH_FRAME_TIME, this.screenFrameTime) * 1.5;
    if (this.lastFrameTime !== null && time - this.lastFrameTime > slowFrameTime) {
      this.slowFrameCount++;
    }
    this.lastFrameTime = time;
    this.frameCount++;
    if (this.frameCount === FRAMES_PER_CHECK) {
      if (this.slowFrameCount >= FRAMES_PER_CHECK / 2) {
        // Half as many pixels each time, down to a quarter
        this.share = Math.max(0.5, this.share * Math.SQRT1_2);
      }
      this.frameCount = 0;
      this.slowFrameCount = 0;
    }
  }

  /** Finds how often the screen updates, since fewer pixels can't make a slow screen any faster. */
  private timeScreen(): void {
    cancelAnimationFrame(this.frameId);
    const times: number[] = [];
    const addTime = (time: number) => {
      times.push(time);
      if (times.length <= FRAMES_PER_SCREEN) {
        this.frameId = requestAnimationFrame(addTime);
      } else {
        this.screenFrameTime = Math.min(...times.slice(1).map((time, i) => time - times[i]!));
      }
    };
    this.frameId = requestAnimationFrame(addTime);
  }
}
