import { getAnimationParts, type Slide } from "presenter";

import { getShownBuild } from "../animation/video";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";

export interface Position {
  readonly slideIndex: number;
  readonly buildIndex: number;
}

/** Where the slide that's showing is remembered, so that refreshing the page goes back to it */
const POSITION_KEY = "presenterEditor:position";

/** Which slide and build are showing. */
export class Navigation {
  position: Position = getSavedPosition();
  /** Shows what's been typed after `g` */
  readonly goBox = createElement("div", {
    className: "message go-command",
    hidden: true,
    role: "status",
  });
  /** What's been typed after `g`, like in a presentation, or null if it isn't being typed */
  private goCommand: string | null = null;
  /** Where `g` then `b` goes back to */
  private previousPosition: Position | null = null;

  constructor(private readonly editor: Editor) {}

  get slide(): Slide | null {
    return this.editor.session?.presentation.slides[this.position.slideIndex] ?? null;
  }

  get isTypingCommand(): boolean {
    return this.goCommand !== null;
  }

  /** Goes to the next or previous build, which could be on another slide. */
  step(direction: 1 | -1): void {
    void this.editor.edits.run(() => {
      const { session, slide } = this.editor;
      if (session === null || slide === null) {
        return;
      }
      const { buildIndex, slideIndex } = this.position;
      const nextBuildIndex = buildIndex + direction;
      const shouldPlay = direction === 1 && this.editor.settings.current.playBuilds;
      // A slide in a video doesn't show its start, so going back from its first build leaves it
      const firstBuildIndex = getShownBuild(slide, 0, this.editor.audio.isVideo);
      if (nextBuildIndex >= firstBuildIndex && nextBuildIndex <= slide.animations.length) {
        this.show({ slideIndex, buildIndex: nextBuildIndex }, shouldPlay);
        return;
      }
      const nextSlide = session.presentation.slides[slideIndex + direction];
      if (nextSlide !== undefined) {
        this.show(
          {
            slideIndex: slideIndex + direction,
            buildIndex: direction === 1 ? 0 : nextSlide.animations.length,
          },
          shouldPlay,
        );
      }
    });
  }

  goTo(slideIndex: number, buildIndex = 0, shouldPlay = false): void {
    void this.editor.edits.run(() => this.show({ slideIndex, buildIndex }, shouldPlay), {
      key: "go to",
    });
  }

  goToBuild(buildIndex: number): void {
    const shouldPlay =
      buildIndex !== this.position.buildIndex && this.editor.settings.current.playBuilds;
    void this.editor.edits.run(
      () => this.show({ slideIndex: this.position.slideIndex, buildIndex }, shouldPlay),
      { key: "go to build" },
    );
  }

  /** Goes somewhere straight away, keeping what's selected if it's on the same slide. */
  show({ buildIndex, slideIndex }: Position, shouldPlay = false): void {
    const { audio, build, messages, playback, selection, session } = this.editor;
    const shownBuildIndex = getShownBuild(
      session?.presentation.slides[slideIndex],
      buildIndex,
      audio.isVideo,
    );
    shouldPlay &&= shownBuildIndex === buildIndex;
    buildIndex = shownBuildIndex;
    messages.hideNote();
    const isSameSlide = slideIndex === this.position.slideIndex;
    const { main } = selection;
    build.activePartIndex = null;
    build.isChangingOriginal = false;
    this.showBuild(slideIndex, buildIndex);
    if (isSameSlide && main !== null) {
      selection.select(main.object, main.parents);
    } else {
      selection.select(null);
    }
    if (shouldPlay) {
      playback.playBuild();
    }
  }

  /** Goes to the slide that a video has played into, without stopping it. */
  followPlayback(slideIndex: number, buildIndex: number): void {
    const { animationControls, build, overview, selection, session } = this.editor;
    // What's chosen and zoomed in on the timeline is for the slide before
    animationControls.timeline.reset();
    this.position = { slideIndex, buildIndex };
    sessionStorage.setItem(POSITION_KEY, JSON.stringify(this.position));
    build.activePartIndex = null;
    build.isChangingOriginal = false;
    session?.hitTester.reset();
    overview.slideList.setCurrent(slideIndex);
    selection.select(null);
    // The clock shows times from where the slide starts, which has to be the new slide's right away
    animationControls.updateTimeline();
  }

  /** Draws a build, without changing what's selected. */
  showBuild(slideIndex: number, buildIndex: number): void {
    const { overlay, overview, playback, session } = this.editor;
    if (slideIndex !== this.position.slideIndex) {
      playback.forget();
    }
    playback.cancel();
    this.position = { slideIndex, buildIndex };
    sessionStorage.setItem(POSITION_KEY, JSON.stringify(this.position));
    this.redraw();
    session?.hitTester.reset();
    overlay.showHover(null);
    overview.slideList.setCurrent(slideIndex);
  }

  redraw(): void {
    // In a video, the slide stays as it is at the playhead until something else is done
    if (this.editor.playback.redraw()) {
      return;
    }
    const { buildIndex, slideIndex } = this.position;
    this.editor.session?.renderer.renderSlide(slideIndex, buildIndex);
  }

  /**
   * Types part of a command that goes to a slide, like in a presentation: `g`, then a slide's
   * number or shortcut, then Enter.
   */
  typeGoCommand(key: string): void {
    const command = this.goCommand ?? "";
    if (key === "Escape") {
      this.goCommand = null;
    } else if (key === "Enter") {
      this.goCommand = null;
      const target = this.findGoTarget(command);
      if (target === null) {
        this.goBox.hidden = true;
        this.editor.messages.showNote(
          `There isn’t a slide numbered or with the shortcut “${command}”.`,
        );
        return;
      }
      this.previousPosition = this.position;
      this.goTo(target.slideIndex, target.buildIndex);
    } else if (key === "Backspace") {
      this.goCommand = command.slice(0, -1);
    } else if (key.length === 1 || this.goCommand === null) {
      this.goCommand = command + key;
    }
    this.goBox.hidden = this.goCommand === null;
    this.goBox.replaceChildren(
      "Go to ",
      createElement("kbd", {}, [this.goCommand || "…"]),
      createElement("small", {}, ["Enter to go"]),
    );
  }

  /** Finds where a command goes, the same as in a presentation. */
  private findGoTarget(command: string): Position | null {
    const slides = this.editor.session?.presentation.slides ?? [];
    const { slideIndex } = this.position;
    const fixed: Record<string, Position | null> = {
      s: { slideIndex: 0, buildIndex: 0 },
      c: { slideIndex, buildIndex: 0 },
      e: { slideIndex: slides.length - 1, buildIndex: slides.at(-1)?.animations.length ?? 0 },
      b: this.previousPosition,
    };
    const hasShortcut = (shortcut: string | string[] | null | undefined) =>
      shortcut === command || (Array.isArray(shortcut) && shortcut.includes(command));
    for (const [index, slide] of slides.entries()) {
      if (hasShortcut(slide.shortcut)) {
        return { slideIndex: index, buildIndex: 0 };
      }
      const buildIndex = slide.animations.findIndex((build) =>
        getAnimationParts(build).some((animation) => hasShortcut(animation.shortcut)),
      );
      if (buildIndex !== -1) {
        return { slideIndex: index, buildIndex: buildIndex + 1 };
      }
    }
    if (Object.hasOwn(fixed, command)) {
      return fixed[command]!;
    }
    const number = /^\d+$/.test(command) ? Number(command) : 0;
    return number >= 1 && number <= slides.length
      ? { slideIndex: number - 1, buildIndex: 0 }
      : null;
  }

  /** Opens the presentation in another tab, starting at the slide that's showing here. */
  present(): void {
    const url = new URL(document.body.dataset["presentation"] ?? "/", window.location.href);
    const title = this.editor.session?.presentation.title;
    if (title !== undefined) {
      // The presentation starts where it was last, if that was recently
      const state = {
        title,
        slideIndex: this.position.slideIndex,
        buildIndex: 0,
        timestamp: Date.now(),
      };
      try {
        localStorage.setItem(`presenterState:${url.pathname}:${title}`, JSON.stringify(state));
      } catch {
        // It starts at the beginning instead
      }
    }
    window.open(url, "_blank");
  }
}

function getSavedPosition(): Position {
  try {
    const { buildIndex, slideIndex } = JSON.parse(sessionStorage.getItem(POSITION_KEY) ?? "{}");
    if (Number.isInteger(slideIndex) && Number.isInteger(buildIndex)) {
      return { slideIndex, buildIndex };
    }
  } catch {
    // It starts at the beginning instead
  }
  return { slideIndex: 0, buildIndex: 0 };
}
