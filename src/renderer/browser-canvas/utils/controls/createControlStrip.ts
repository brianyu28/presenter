/** Buttons that appear over a deck when the pointer moves, for people who don't know the keys. */

export interface ControlStrip {
  /** Shows where the deck is and which buttons apply. */
  update(state: ControlStripState): void;
  /** Shows the strip for a few seconds. */
  show(): void;
  hide(): void;
  destroy(): void;
}

export interface ControlStripState {
  readonly slide: number;
  readonly slideCount: number;
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
  readonly isFullscreen: boolean;
  /** Whether the deck can go full screen on another screen and open the navigator on this one. */
  readonly canPresent: boolean;
  /** Whether another window went live in place of this one. */
  readonly isReplaced: boolean;
}

interface Actions {
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  /** Opens the navigator, for decks that fill their page. */
  readonly onNavigator: (() => void) | null;
  readonly onFullscreen: (() => void) | null;
  readonly onPresent: () => void;
  readonly onHelp: () => void;
  /** Goes live in this window again, after another window replaced it. */
  readonly onTakeOver: () => void;
}

/** Marks the strip, and the help it opens, so that taps on them don't change slides. */
export const CONTROLS_ATTRIBUTE = "data-presenter-controls";

const HIDE_DELAY = 2500;

const ICONS = {
  previous: "M15 18l-6-6 6-6",
  next: "M9 18l6-6-6-6",
  navigator: "M3 5h18v14H3zM14 5v14M17 9h1M17 12h1",
  present: "M3 5h18v11H3zM12 16v4M8 20h8M10 8l4 2.5-4 2.5z",
  enterFullscreen: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  exitFullscreen: "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.4M12 16.5h.01",
} as const;

const STYLES = `
.presenter-controls {
  position: absolute;
  left: 12px;
  bottom: 12px;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: 8px;
  background: rgba(24, 24, 28, 0.78);
  color: #fff;
  font: 600 14px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  opacity: 0;
  pointer-events: none;
  transform: translateY(6px);
  transition: opacity 0.2s, transform 0.2s;
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  user-select: none;
  -webkit-user-select: none;
}
.presenter-controls[data-visible="true"] {
  opacity: 1;
  pointer-events: auto;
  transform: none;
}
.presenter-controls button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  touch-action: manipulation;
}
.presenter-controls button:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
}
.presenter-controls button:disabled {
  opacity: 0.35;
  cursor: default;
}
.presenter-controls button:focus-visible {
  outline: 2px solid #8b82ff;
  outline-offset: -2px;
}
.presenter-controls svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.presenter-controls-count {
  min-width: 56px;
  padding: 0 4px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.presenter-controls-gap {
  width: 1px;
  height: 20px;
  margin: 0 4px;
  background: rgba(255, 255, 255, 0.24);
}
.presenter-controls-replaced {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 4px 0 8px;
  white-space: nowrap;
}
.presenter-controls .presenter-controls-text {
  width: auto;
  padding: 0 10px;
  background: rgba(255, 255, 255, 0.16);
  font: inherit;
}
.presenter-controls .presenter-controls-text:hover {
  background: rgba(255, 255, 255, 0.28);
}
.presenter-controls [hidden] {
  display: none;
}
@media (pointer: coarse) {
  .presenter-controls button {
    width: 44px;
    height: 44px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .presenter-controls {
    transition: none;
  }
}
`;

/** Adds the deck's controls to its container, hidden until the pointer moves. */
export function createControlStrip(container: HTMLElement, actions: Actions): ControlStrip {
  const doc = container.ownerDocument;
  const style = doc.createElement("style");
  style.textContent = STYLES;

  const element = doc.createElement("div");
  element.className = "presenter-controls";
  element.setAttribute("role", "toolbar");
  element.setAttribute("aria-label", "Presentation controls");
  element.setAttribute(CONTROLS_ATTRIBUTE, "");

  const button = (label: string, content: Node, onClick: () => void) => {
    const result = doc.createElement("button");
    result.type = "button";
    result.title = label;
    result.setAttribute("aria-label", label);
    result.appendChild(content);
    result.addEventListener("click", (event) => {
      onClick();
      // Keys that change slides skip focused buttons, so don't keep focus after a click
      if (event.detail > 0) {
        result.blur();
      }
      show();
    });
    return result;
  };

  const iconButton = (label: string, path: string, onClick: () => void) =>
    button(label, createIcon(doc, path), onClick);

  const previous = iconButton("Previous", ICONS.previous, actions.onPrevious);
  const count = doc.createElement("span");
  count.className = "presenter-controls-count";
  const next = iconButton("Next", ICONS.next, actions.onNext);
  const gap = doc.createElement("span");
  gap.className = "presenter-controls-gap";
  const navigatorButton = actions.onNavigator
    ? iconButton("Navigator (`)", ICONS.navigator, actions.onNavigator)
    : null;
  const present = iconButton(
    "Present on the other screen, with the navigator on this one",
    ICONS.present,
    actions.onPresent,
  );
  const fullscreen = actions.onFullscreen
    ? iconButton("Full screen (F)", ICONS.enterFullscreen, actions.onFullscreen)
    : null;
  const help = iconButton("Keyboard shortcuts (?)", ICONS.help, actions.onHelp);
  const replaced = doc.createElement("div");
  replaced.className = "presenter-controls-replaced";
  replaced.hidden = true;
  const takeOver = button(
    "Go live in this window instead of the other one",
    doc.createTextNode("Use this window"),
    actions.onTakeOver,
  );
  takeOver.className = "presenter-controls-text";
  replaced.append("Live in another window", takeOver);

  for (const child of [
    previous,
    count,
    next,
    gap,
    navigatorButton,
    present,
    fullscreen,
    help,
    replaced,
  ]) {
    if (child !== null) {
      element.appendChild(child);
    }
  }
  container.appendChild(style);
  container.appendChild(element);

  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let isHovered = false;
  let drawnFullscreen: boolean | null = null;

  const scheduleHide = () => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
    }
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (!isHovered && !element.contains(doc.activeElement)) {
        hide();
      }
    }, HIDE_DELAY);
  };

  function show(): void {
    element.dataset.visible = "true";
    scheduleHide();
  }

  function hide(): void {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    // Being replaced stays on the screen, since nothing else says that this window isn't live
    element.dataset.visible = String(!replaced.hidden);
  }

  element.addEventListener("pointerenter", () => {
    isHovered = true;
  });
  element.addEventListener("pointerleave", () => {
    isHovered = false;
    scheduleHide();
  });
  element.addEventListener("focusin", show);
  element.addEventListener("focusout", scheduleHide);

  return {
    update(state) {
      count.textContent = `${state.slide + 1} / ${state.slideCount}`;
      previous.disabled = !state.hasPrevious;
      next.disabled = !state.hasNext;
      present.hidden = !state.canPresent || state.isFullscreen;
      if (replaced.hidden === state.isReplaced) {
        replaced.hidden = !state.isReplaced;
        show();
      }
      if (fullscreen !== null && drawnFullscreen !== state.isFullscreen) {
        drawnFullscreen = state.isFullscreen;
        const label = state.isFullscreen ? "Exit full screen (F)" : "Full screen (F)";
        fullscreen.title = label;
        fullscreen.setAttribute("aria-label", label);
        fullscreen.replaceChildren(
          createIcon(doc, state.isFullscreen ? ICONS.exitFullscreen : ICONS.enterFullscreen),
        );
      }
    },
    show,
    hide,
    destroy() {
      hide();
      element.remove();
      style.remove();
    },
  };
}

function createIcon(doc: Document, path: string): SVGSVGElement {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const pathElement = doc.createElementNS("http://www.w3.org/2000/svg", "path");
  pathElement.setAttribute("d", path);
  svg.appendChild(pathElement);
  return svg;
}
