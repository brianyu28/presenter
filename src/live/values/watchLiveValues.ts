import { liveStore } from "./liveStore";
import { isLiveChangeRunning } from "./resolveLiveValues";

/** How often screen readers hear about slides that change with live data, in milliseconds. */
const DESCRIPTION_INTERVAL = 10_000;

/** Calls `redraw` for each frame while live values animate to new data, until `signal` aborts. */
export function watchLiveValues(
  redraw: () => void,
  /** Describes the slide again, less often, since screen readers read all of it each time */
  describe: () => void,
  signal: AbortSignal,
): void {
  let frameId: number | null = null;
  let descriptionTimer: ReturnType<typeof setTimeout> | undefined;

  const drawFrame = () => {
    frameId = null;
    redraw();
    if (isLiveChangeRunning()) {
      frameId = requestAnimationFrame(drawFrame);
    }
  };
  const unsubscribe = liveStore.subscribe(() => {
    frameId ??= requestAnimationFrame(drawFrame);
    descriptionTimer ??= setTimeout(() => {
      descriptionTimer = undefined;
      describe();
    }, DESCRIPTION_INTERVAL);
  });
  signal.addEventListener("abort", () => {
    unsubscribe();
    clearTimeout(descriptionTimer);
    if (frameId !== null) {
      cancelAnimationFrame(frameId);
    }
  });
}
