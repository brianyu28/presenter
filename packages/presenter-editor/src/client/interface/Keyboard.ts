import type { Editor } from "../editor";
import { isTyping } from "./dom";
import { createShortcutsDialog } from "./shortcuts";

/** What to do for a key, unless it returns false because the key doesn't do anything now. */
type KeyAction = (event: KeyboardEvent) => unknown;

/** How far the arrow keys move an object, in its coordinates. */
const NUDGE = 10;
const LARGE_NUDGE = 100;
const NUDGE_DIRECTIONS: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Keys that work while all of the slides are showing. */
const GRID_KEYS = new Set(["`", "Escape", "?", "ArrowLeft", "ArrowRight", " ", "[", "]"]);

/** Keyboard shortcuts. The ones that people need to know about are listed in `shortcuts.ts` too. */
export class Keyboard {
  readonly shortcutsDialog = createShortcutsDialog(() => ({
    sendKey: this.editor.settings.current.sendKey,
    hasAgent: this.editor.agents.current !== undefined,
  }));

  constructor(private readonly editor: Editor) {}

  start(): void {
    window.addEventListener("keydown", (event) => this.onKeyDown(event));
  }

  /** Keys that work while ⌘ or Control is held down. */
  private readonly commandKeys: Partial<Record<string, KeyAction>> = {
    z: (event) => this.undo(event.shiftKey),
    c: () => this.copy(false),
    x: () => this.copy(true),
    v: () => this.editor.objects.canPaste && this.editor.objects.paste(),
    d: () => {
      const { objects, selection, slides } = this.editor;
      void (selection.main === null ? slides.duplicate() : objects.duplicate());
    },
    g: ({ shiftKey }) => {
      const { objects } = this.editor;
      void (shiftKey ? objects.ungroup() : objects.group());
    },
    a: () => this.editor.selection.selectAll(),
    "=": () => this.editor.stage.zoomIn(),
    "+": () => this.editor.stage.zoomIn(),
    "-": () => this.editor.stage.zoomOut(),
    "0": () => this.editor.stage.setZoom(1),
  };

  /** Keys that work on their own, or with Shift if that's part of typing them. */
  private readonly keys: Partial<Record<string, KeyAction>> = {
    " ": ({ target }) => {
      // Other buttons are pressed by this key. Like in a presentation, it goes to the next build.
      const canStep = !(target instanceof HTMLButtonElement) || isInTimeline(target, "ol");
      return canStep && this.editor.navigation.step(1);
    },
    ArrowLeft: () => this.editor.navigation.step(-1),
    ArrowRight: () => this.editor.navigation.step(1),
    Backspace: ({ target }) => this.remove(target),
    Delete: ({ target }) => this.remove(target),
    Escape: () => this.cancel(),
    "1": () => this.editor.sidePanel.toggleTab("code"),
    "2": () => this.editor.sidePanel.toggleTab("properties"),
    "3": () => this.editor.sidePanel.toggleTab("prompts"),
    "[": () => this.toggleSetting("showSlides"),
    "]": () => this.toggleSetting("showPanel"),
    a: () => this.toggleSetting("showTimeline"),
    p: () => this.editor.agents.toggleComposer(),
    "/": () => this.editor.agents.toggleComposer(true),
    g: () => this.editor.navigation.typeGoCommand(""),
    r: () => this.editor.playback.play(),
    "`": () => this.editor.overview.toggleGrid(),
    "?": () => this.shortcutsDialog.open(),
  };

  private onKeyDown(event: KeyboardEvent): void {
    const isCommand = event.metaKey || event.ctrlKey;
    if (isCommand && event.key === ",") {
      // Like in other apps, this works even while typing
      event.preventDefault();
      void this.editor.settings.open();
      return;
    }
    // Keys go to dialogs and menus while they're open, rather than to what's behind them
    if (isTyping(event.target) || document.querySelector("dialog[open], :popover-open") !== null) {
      return;
    }
    const action = this.findAction(event, isCommand);
    if (action !== undefined && action(event) !== false) {
      event.preventDefault();
    }
  }

  private findAction(
    { altKey, key, shiftKey }: KeyboardEvent,
    isCommand: boolean,
  ): KeyAction | undefined {
    const { dragging, navigation, overview, selection } = this.editor;
    // Objects can't be seen behind all of the slides, so only keys for slides work
    if (overview.gridView.isOpen) {
      const isAllowed = isCommand ? key.toLowerCase() === "z" : GRID_KEYS.has(key);
      if (!isAllowed) {
        return undefined;
      }
    }
    if (isCommand) {
      return altKey ? undefined : this.commandKeys[key.toLowerCase()];
    }
    if (navigation.isTypingCommand) {
      return () => navigation.typeGoCommand(key);
    }
    const direction = NUDGE_DIRECTIONS[key];
    if (direction !== undefined && selection.main !== null) {
      const distance = shiftKey ? LARGE_NUDGE : NUDGE;
      return () => dragging.nudge(direction[0] * distance, direction[1] * distance);
    }
    return altKey ? undefined : this.keys[key];
  }

  private undo(isRedo: boolean): void {
    const { dragging, edits } = this.editor;
    if (dragging.isNudging && !isRedo) {
      // There's nothing to undo yet, since the movement isn't saved
      dragging.cancel();
    } else {
      void edits.changeHistory(isRedo ? "redo" : "undo");
    }
  }

  /** Copies what's selected on the slide, unless there's also text selected somewhere. */
  private copy(isCutting: boolean): boolean {
    const hasText = (window.getSelection()?.toString() ?? "") !== "";
    if (this.editor.selection.main === null || hasText) {
      return false;
    }
    void this.editor.objects.copy(isCutting);
    return true;
  }

  /** Removes whatever the key is most likely for, which depends on what has the focus. */
  private remove(target: EventTarget | null): void {
    const { animations, build, objects, overview, selection, slides } = this.editor;
    if (isInTimeline(target, ".builds")) {
      void animations.remove(null);
    } else if (isInTimeline(target, ".parts")) {
      void animations.remove(build.activePartIndex);
    } else if (selection.main !== null) {
      void objects.remove();
    } else if (overview.slideList.element.contains(document.activeElement)) {
      void slides.remove();
    }
  }

  /** Leaves whatever was started last, or selects less. */
  private cancel(): void {
    const { dragging, overview, pointing, selection } = this.editor;
    if (overview.gridView.isOpen) {
      overview.toggleGrid(false);
    } else if (pointing.isActive) {
      pointing.setActive(false);
    } else if (dragging.isActive) {
      dragging.cancel();
    } else {
      selection.selectParent();
    }
  }

  private toggleSetting(key: "showPanel" | "showSlides" | "showTimeline"): void {
    const { settings } = this.editor;
    void settings.save({ [key]: !settings.current[key] });
  }
}

function isInTimeline(target: EventTarget | null, selector: string): boolean {
  return target instanceof Element && target.closest(`.timeline ${selector}`) !== null;
}
