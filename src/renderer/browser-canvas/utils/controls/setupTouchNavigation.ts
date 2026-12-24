import { CLICK_BUTTONS } from "../handlers/HandlerLayer";
import { WEB_VIEW_ATTRIBUTE } from "../webViews/LiveWebView";
import { CONTROLS_ATTRIBUTE } from "./createControlStrip";

interface Callbacks {
  readonly onNext: () => void;
  readonly onPrevious: () => void;
  /** Called whenever a finger touches the deck, like to show its controls. */
  readonly onTouch: () => void;
}

/** How far a finger moves to swipe, and at most to tap, in CSS pixels. */
const SWIPE_DISTANCE = 50;
const TAP_SLOP = 12;
const TAP_DURATION = 500;
/** Taps on this much of the deck's left side go back; anywhere else goes forward. */
const PREVIOUS_AREA = 0.3;

/** Elements that take taps themselves, which don't change slides, including anything in web views. */
const OWN_TAPS = `a, button, input, textarea, select, label, video, audio, iframe, [contenteditable], [${WEB_VIEW_ATTRIBUTE}], [${CONTROLS_ATTRIBUTE}]`;

/**
 * Lets people change slides with a finger or pen, like on a tablet: swipe left or tap to go
 * forward, and swipe right or tap the left side to go back.
 */
export function setupTouchNavigation(
  container: HTMLElement,
  { onNext, onPrevious, onTouch }: Callbacks,
  signal: AbortSignal,
): void {
  // Vertical scrolling and zooming still work, but horizontal swipes come here
  container.style.touchAction = "pan-y pinch-zoom";

  // A finger can also select text, or tap to let go of it, which doesn't change slides
  const isTextSelected = () => {
    const selection = window.getSelection();
    return selection?.isCollapsed === false && container.contains(selection.anchorNode);
  };

  const active = new Set<number>();
  let start: { id: number; x: number; y: number; time: number; canTap: boolean } | null = null;

  container.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "mouse") {
        return;
      }
      active.add(event.pointerId);
      onTouch();
      const target = event.target as Element | null;
      // A second finger is a pinch, not a tap, and once zoomed in, dragging moves around the slide
      const isZoomed = (window.visualViewport?.scale ?? 1) > 1.01;
      const canTap = target?.closest(OWN_TAPS) === null;
      const canSwipe = canTap || target?.closest(CLICK_BUTTONS) != null;
      const { clientX: x, clientY: y, pointerId: id, timeStamp: time } = event;
      start =
        active.size === 1 && !isZoomed && !isTextSelected() && canSwipe
          ? { id, x, y, time, canTap }
          : null;
    },
    { signal },
  );

  const end = (event: PointerEvent, isCancelled: boolean) => {
    active.delete(event.pointerId);
    if (start === null || event.pointerId !== start.id) {
      return;
    }
    const { canTap, x, y, time } = start;
    start = null;
    if (isCancelled || isTextSelected()) {
      return;
    }
    const dx = event.clientX - x;
    const dy = event.clientY - y;
    if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.5) {
      (dx < 0 ? onNext : onPrevious)();
    } else if (
      canTap &&
      Math.abs(dx) <= TAP_SLOP &&
      Math.abs(dy) <= TAP_SLOP &&
      event.timeStamp - time <= TAP_DURATION
    ) {
      const rect = container.getBoundingClientRect();
      const isPrevious = event.clientX - rect.left < rect.width * PREVIOUS_AREA;
      (isPrevious ? onPrevious : onNext)();
    }
  };
  container.addEventListener("pointerup", (event) => end(event, false), { signal });
  container.addEventListener("pointercancel", (event) => end(event, true), { signal });
}
