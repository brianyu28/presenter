import type { VariableSession } from "../../variables/VariableSession";
import { liveStore } from "./liveStore";
import { isLiveChangeRunning } from "./resolveLiveValues";

/** How often screen readers hear about slides that change with live data, in milliseconds. */
const DESCRIPTION_INTERVAL = 10_000;
/** How long after a change by hand they hear about it. */
const HAND_CHANGE_DELAY = 1000;

/**
 * Calls `redraw` for each frame while live values animate to new data, or variables that were
 * changed by hand do, until `signal` aborts.
 */
export function watchLiveValues(
  redraw: () => void,
  /** Describes the slide again, less often, since screen readers read all of it each time */
  describe: () => void,
  variables: VariableSession,
  signal: AbortSignal,
): void {
  let frameId: number | null = null;
  let descriptionTimer: ReturnType<typeof setTimeout> | undefined;

  const drawFrame = () => {
    frameId = null;
    redraw();
    if (isLiveChangeRunning() || variables.isChanging) {
      // A listener that changed another variable may have asked for the next frame already
      frameId ??= requestAnimationFrame(drawFrame);
    }
  };
  const drawSoon = (descriptionDelay: number) => {
    frameId ??= requestAnimationFrame(drawFrame);
    descriptionTimer ??= setTimeout(() => {
      descriptionTimer = undefined;
      describe();
    }, descriptionDelay);
  };
  const stopWatching = [
    liveStore.subscribe(() => drawSoon(DESCRIPTION_INTERVAL)),
    variables.subscribe(() => drawSoon(HAND_CHANGE_DELAY)),
  ];
  signal.addEventListener("abort", () => {
    stopWatching.forEach((stop) => stop());
    clearTimeout(descriptionTimer);
    if (frameId !== null) {
      cancelAnimationFrame(frameId);
    }
  });
}
