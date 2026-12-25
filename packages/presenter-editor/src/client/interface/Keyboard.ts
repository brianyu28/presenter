import { createChangeChoice } from "../animation/AnimationEdits";
import { FRAME_TOLERANCE, getSlideStart } from "../animation/video";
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

/** How far past a marker the playhead can be while playing for "previous" to skip it */
const PLAYING_MARKER_GAP = 300;

/** Keyboard shortcuts. The ones that people need to know about are listed in `shortcuts.ts` too. */
export class Keyboard {
  readonly shortcutsDialog = createShortcutsDialog(() => ({
    sendKey: this.editor.settings.current.sendKey,
    hasAgent: this.editor.agents.current !== undefined,
    isVideo: this.editor.audio.isVideo,
  }));

  /** Whether the focus was last moved with Tab, rather than by clicking */
  private isTabbing = false;

  constructor(private readonly editor: Editor) {}

  start(): void {
    window.addEventListener("keydown", (event) => this.onKeyDown(event));
    window.addEventListener("pointerdown", () => (this.isTabbing = false), { capture: true });
    window.addEventListener("keydown", (event) => event.key === "Tab" && (this.isTabbing = true), {
      capture: true,
    });
  }

  /** Keys that work while ⌘ or Control is held down. */
  private readonly commandKeys: Partial<Record<string, KeyAction>> = {
    z: (event) => this.undo(event.shiftKey),
    c: () => this.copy(false),
    x: () => this.copy(true),
    v: () => {
      const { objectEdits } = this.editor;
      if (!objectEdits.canPaste) {
        return false;
      }
      this.leaveSlideList();
      return objectEdits.paste();
    },
    d: () => {
      const { objectEdits, selection, slideEdits } = this.editor;
      void (selection.main === null ? slideEdits.duplicate() : objectEdits.duplicate());
    },
    g: ({ shiftKey }) => {
      const { objectEdits } = this.editor;
      void (shiftKey ? objectEdits.ungroup() : objectEdits.group());
    },
    a: () => {
      this.leaveSlideList();
      this.editor.selection.selectAll();
    },
    // With Shift, these are typed as braces on some keyboards
    "]": ({ shiftKey }) => this.reorder(1, shiftKey),
    "[": ({ shiftKey }) => this.reorder(-1, shiftKey),
    "}": () => this.reorder(1, true),
    "{": () => this.reorder(-1, true),
    "=": () => this.editor.stage.zoomIn(),
    "+": () => this.editor.stage.zoomIn(),
    "-": () => this.editor.stage.zoomOut(),
    "0": () => this.editor.stage.setZoom(1),
  };

  /** Keys that work on their own, or with Shift if that's part of typing them. */
  private readonly keys: Partial<Record<string, KeyAction>> = {
    " ": ({ target }) => {
      // Buttons that were chosen with the keyboard are pressed by this key, but ones that were
      // clicked keep the focus, so the key does what it usually does instead. That includes a menu
      // button that gets the focus back when its menu closes. Like in a presentation, it goes to
      // the next build.
      const canStep =
        !(target instanceof HTMLButtonElement) ||
        !this.isTabbing ||
        !target.matches(":focus-visible") ||
        this.editor.animationControls.timeline.findList(target) !== null;
      // In a video, it plays and pauses along with the audio, unless all of the slides are showing
      if (canStep && this.editor.audio.isVideo && !this.editor.overview.gridView.isOpen) {
        return this.editor.playback.togglePlaying();
      }
      return canStep && this.editor.navigation.step(1);
    },
    m: () => this.toggleMarker(),
    // For keyframe, since this is the most common animation
    k: () => this.addChange(),
    ",": () => this.goToMarker(-1),
    ".": () => this.goToMarker(1),
    // Like in audio and video apps, these go back to the start
    Home: () => this.goToSlideStart(),
    // Unless a button is focused, since this key presses it
    Enter: ({ target }) => !(target instanceof HTMLButtonElement) && this.goToSlideStart(),
    ArrowLeft: () => this.editor.navigation.step(-1),
    ArrowRight: () => this.editor.navigation.step(1),
    // Only once while held down, since each slide or animation removed shows another one
    Backspace: ({ repeat, target }) => !repeat && this.remove(target),
    Delete: ({ repeat, target }) => !repeat && this.remove(target),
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
    r: () => this.editor.playback.playSlide(),
    "`": () => this.editor.overview.toggleGrid(),
    "?": () => this.shortcutsDialog.open(),
  };

  /** Where the playhead is in a video, or null if this isn't a video. */
  private getVideoTime(): number | null {
    const { audio, playback, position, session } = this.editor;
    if (!audio.isVideo || session === null) {
      return null;
    }
    return playback.videoTime ?? getSlideStart(session.presentation, position.slideIndex);
  }

  /**
   * Marks where the playhead is in a video, to line animations up with what's heard there, or
   * removes the marker that the playhead is on.
   */
  private toggleMarker(): boolean {
    const { animationControls, audio } = this.editor;
    const time = this.getVideoTime();
    if (time === null) {
      return false;
    }
    const existing = audio.markers.find((marker) => Math.abs(marker - time) <= FRAME_TOLERANCE);
    if (existing === undefined) {
      audio.addMarker(time);
    } else {
      audio.removeMarker(existing);
    }
    animationControls.updateTimeline();
    return true;
  }

  /** Moves the playhead to the next or previous marker, which can be on another slide. */
  private goToMarker(direction: 1 | -1): boolean {
    const { audio, playback } = this.editor;
    const time = this.getVideoTime();
    if (time === null) {
      return false;
    }
    // While playing, the playhead has moved on a little since it was at the last marker
    const gap = playback.isPlaying ? PLAYING_MARKER_GAP : FRAME_TOLERANCE;
    const markers = direction === 1 ? audio.markers : [...audio.markers].reverse();
    const marker = markers.find((each) => (each - time) * direction > gap);
    if (marker !== undefined) {
      playback.seekVideo(marker);
    }
    return true;
  }

  /**
   * Adds an animation that changes the selected object in the current build, or in a new one at
   * the start of the slide, so that changes to it then go there.
   */
  private addChange(): void {
    const { animations, messages, position, selection } = this.editor;
    if (selection.main === null) {
      messages.showNote("Select an object to animate it.");
      return;
    }
    void animations.add(createChangeChoice([]), position.buildIndex === 0);
  }

  private goToSlideStart(): boolean {
    const { audio, playback, position, session } = this.editor;
    if (!audio.isVideo || session === null) {
      return false;
    }
    playback.seekVideo(getSlideStart(session.presentation, position.slideIndex));
    return true;
  }

  private onKeyDown(event: KeyboardEvent): void {
    const isCommand = event.metaKey || event.ctrlKey;
    if (isCommand && event.key === ",") {
      // Like in other apps, this works even while typing
      event.preventDefault();
      void this.editor.settings.open();
      return;
    }
    // The browser would go back or forward a page, even when there's nothing to move
    if (isCommand && "[]{}".includes(event.key) && event.key.length === 1) {
      event.preventDefault();
    }
    // Controls that aren't typed in, like a checkbox, leave keys like ⌘Z to the editor
    const { target } = event;
    const isControl =
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLInputElement && ["checkbox", "radio", "range"].includes(target.type));
    // Keys go to dialogs and menus while they're open, rather than to what's behind them
    if (
      (isTyping(target) && !(isCommand && isControl)) ||
      document.querySelector("dialog[open], :popover-open") !== null
    ) {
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
    const { nudging, navigation, overview, selection } = this.editor;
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
      return () => nudging.nudge(direction[0] * distance, direction[1] * distance);
    }
    return altKey ? undefined : this.keys[key];
  }

  private undo(isRedo: boolean): void {
    const { history, nudging } = this.editor;
    if (nudging.isActive && !isRedo) {
      // There's nothing to undo yet, since the movement isn't saved
      nudging.cancel();
    } else {
      void history.change(isRedo ? "redo" : "undo");
    }
  }

  /** Copies what's selected on the slide, unless there's also text selected somewhere. */
  private copy(isCutting: boolean): boolean {
    const hasText = (window.getSelection()?.toString() ?? "") !== "";
    if (this.editor.selection.main === null || hasText) {
      return false;
    }
    void this.editor.objectEdits.copy(isCutting);
    return true;
  }

  /** Moves the selected object in front of or behind others, if it's the only one selected. */
  private reorder(direction: 1 | -1, isAll: boolean): boolean {
    const { objectEdits, selection } = this.editor;
    if (selection.main === null || selection.hasExtras) {
      return false;
    }
    void objectEdits.reorder(direction, isAll);
    return true;
  }

  /**
   * Takes the focus away from the list of slides, since what comes next is about the objects that
   * are being selected, rather than the slide that was chosen there.
   */
  private leaveSlideList(): void {
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      this.editor.overview.slideList.element.contains(focused)
    ) {
      focused.blur();
    }
  }

  /** Removes whatever the key is most likely for, which depends on what has the focus. */
  private remove(target: EventTarget | null): void {
    const { animations, build, objectEdits, overview, selection, slideEdits } = this.editor;
    const list = this.editor.animationControls.timeline.findList(target);
    if (list === "builds") {
      void animations.remove(null);
    } else if (list === "parts") {
      void animations.remove(build.activePartIndex);
    } else if (overview.slideList.element.contains(document.activeElement)) {
      // A slide that's chosen in the list is removed, rather than whatever's selected on it
      void slideEdits.remove();
    } else if (selection.main !== null) {
      void objectEdits.remove();
    }
  }

  /** Leaves whatever was started last, or selects less. */
  private cancel(): void {
    const { animationControls, dragging, nudging, overview, pointing, selection } = this.editor;
    if (overview.gridView.isOpen) {
      overview.toggleGrid(false);
    } else if (pointing.isActive) {
      pointing.setActive(false);
    } else if (dragging.isActive) {
      nudging.cancel();
      dragging.cancel();
    } else if (animationControls.timeline.range !== null) {
      // Part of a video's slide that's chosen in the timeline
      animationControls.timeline.clearRange();
    } else {
      selection.selectParent();
    }
  }

  private toggleSetting(key: "showPanel" | "showSlides" | "showTimeline"): void {
    const { settings } = this.editor;
    void settings.save({ [key]: !settings.current[key] });
  }
}
