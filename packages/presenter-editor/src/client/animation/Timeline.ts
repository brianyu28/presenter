import { Child, copyText, createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";
import { getClockText, getPartText, getTimeText } from "./animations";
import type { Waveform } from "./AudioTrack";
import {
  followPointer,
  getKeyTimes,
  KeyTime,
  SNAP_DISTANCE,
  snapTime,
  TIME_STEP,
  TimelineDragging,
} from "./timelineInput";
import { MINIMUM_SPAN, TimelineView, TimeRange, ZOOM_STEP } from "./timelineView";
import { VideoTrack } from "./VideoTrack";

export type { TimeRange } from "./timelineView";

/** A change to when part of a build happens. */
export interface Timing {
  readonly key: "delay" | "duration";
  readonly value: number;
}

export interface TimelinePart {
  readonly label: string;
  readonly name: string;
  /** In milliseconds into the build */
  readonly base: number;
  readonly start: number;
  readonly end: number;
  readonly kind: "animation" | "change" | "pause";
  /** Which of the times can be changed */
  readonly timings: Timing["key"][];
  readonly canMove: boolean;
}

export interface TimelineBuild {
  readonly label: string;
  readonly canMove: boolean;
}

interface TimelineProps {
  readonly addBuildButton: HTMLElement;
  readonly addPartButton: HTMLElement;
  readonly onSelectBuild: (buildIndex: number) => void;
  readonly onSelectPart: (partIndex: number) => void;
  readonly onMoveBuild: (from: number, to: number) => void;
  readonly onMovePart: (from: number, to: number) => void;
  /** Moves part of the current build into another build, or a new one if it's null. */
  readonly onMovePartToBuild: (partIndex: number, buildIndex: number | null) => void;
  readonly onChangeTiming: (partIndex: number, timing: Timing) => void;
  readonly onPlay: () => void;
  readonly onChangeLayout: (layout: Partial<TimelineLayout>) => void;
  /** Shows the slide partway through the build, or as usual again if the time is null. */
  readonly onSeek: (time: number | null) => void;
  /** Changes how long the slide lasts in a video, and whether the slides after it move too. */
  readonly onChangeSlideDuration: (duration: number, keepLaterSlides: boolean) => void;
  /** Goes to a time in a video, which can be on another slide */
  readonly onSeekVideo: (videoTime: number) => void;
  readonly onRemoveMarker: (videoTime: number) => void;
}

/** What the timeline shows for a slide in a presentation that's a video. */
export interface TimelineVideo {
  /** When the slide starts in the video, in milliseconds */
  readonly slideStart: number;
  /** How long the slide lasts, in milliseconds */
  readonly slideDuration: number;
  /** When the current build starts, in milliseconds since the slide's first build started */
  readonly buildOffset: number;
  readonly waveform: Waveform | null;
  /** Where the video starts in the audio, in milliseconds, or null without any */
  readonly audioStart: number | null;
  /** Times in the video, in milliseconds */
  readonly markers: readonly number[];
  readonly slideIndex: number;
}

interface TimelineLayout {
  readonly isVisible: boolean;
  /** In pixels */
  readonly height: number;
}

/** The smallest height that still shows something useful. Making it smaller hides it. */
const MINIMUM_HEIGHT = 110;
/** The most of the window that it can take up, which leaves room for the slide. */
const MAXIMUM_PROPORTION = 0.7;
const HEIGHT_STEP = 20;

/** Shows a slide's builds, and what happens in the current one. */
export class Timeline {
  private readonly builds = createElement("ol", { className: "builds" });
  private readonly playButton = createElement(
    "button",
    { className: "icon-button play-build", onclick: () => this.props.onPlay() },
    [createIcon("play")],
  );
  private readonly zoomControls = createElement("span", { className: "timeline-zoom" }, [
    createElement(
      "button",
      {
        className: "icon-button",
        title: "Zoom out (or pinch, or scroll with ⌘)",
        ariaLabel: "Zoom out",
        onclick: () => this.view.zoom(ZOOM_STEP, this.playheadTime),
      },
      [createIcon("zoomOut")],
    ),
    createElement(
      "button",
      {
        className: "icon-button",
        title: "Zoom in (or pinch, or scroll with ⌘)",
        ariaLabel: "Zoom in",
        onclick: () => this.view.zoom(1 / ZOOM_STEP, this.playheadTime),
      },
      [createIcon("zoomIn")],
    ),
    createElement(
      "button",
      { className: "zoom-fit", title: "Show the whole slide", onclick: () => this.view.set(null) },
      ["Fit"],
    ),
  ]);
  private readonly ruler = createElement("div", { className: "ruler" });
  private readonly rows = createElement("ol", { className: "parts" });
  private readonly playhead = createElement("div", { className: "playhead", hidden: true });
  private readonly view = new TimelineView(this.ruler, () => this.render());
  private readonly videoTrack = new VideoTrack({
    view: this.view,
    getSnapTargets: () => this.getSnapTargets(),
    onSeek: (time) => this.props.onSeek(time),
    onSeekVideo: (videoTime) => this.props.onSeekVideo(videoTime),
    onRemoveMarker: (videoTime) => this.props.onRemoveMarker(videoTime),
    onChangeSlideDuration: (duration, keepLaterSlides) =>
      this.props.onChangeSlideDuration(duration, keepLaterSlides),
    onSelectPart: (index) => this.props.onSelectPart(index),
    onChangeRange: () => this.render(),
    releaseFocus: () => this.releaseFocus(),
  });
  private readonly tracks = createElement("div", { className: "tracks" }, [
    // Lines that go across every row, like the playhead, are as tall as all of the rows, which
    // can be taller than what's scrolled into view
    createElement("div", { className: "tracks-content" }, [
      this.ruler,
      this.videoTrack.audioRow,
      this.rows,
      this.videoTrack.marks,
      createElement("div", { className: "playhead-area" }, [this.playhead]),
    ]),
  ]);
  private readonly toggle = createElement(
    "button",
    {
      className: "icon-button toggle",
      onclick: () => this.props.onChangeLayout({ isVisible: !this.layout.isVisible }),
    },
    [createIcon("chevronDown")],
  );
  private readonly summary = createElement("span", { className: "summary" });
  /** How far into the slide the playhead is, in a presentation with a soundtrack, which copies it */
  private readonly clock = createElement("button", {
    className: "playhead-clock",
    hidden: true,
    onclick: () => this.copyClock(),
  });
  private readonly resizer = createElement("div", {
    className: "resizer",
    role: "separator",
    tabIndex: 0,
    title: "Drag to resize",
    ariaLabel: "Height of animations",
    ariaOrientation: "horizontal",
    onpointerdown: (event) => this.startResizing(event),
    onkeydown: (event) => {
      const direction = { ArrowUp: 1, ArrowDown: -1 }[event.key];
      if (direction !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        this.finishResizing(this.layout.height + direction * HEIGHT_STEP);
      }
    },
  });
  private layout: TimelineLayout = { isVisible: true, height: 0 };
  private readonly empty = createElement("p", { className: "empty" });
  readonly element: HTMLElement;
  private readonly dragging: TimelineDragging;

  private hasTransition = false;
  /** Whether the play button plays the slide's transition, since none of its builds are chosen */
  private canPlayTransition = false;
  /** Where the playhead is, if it's showing */
  private playheadTime: number | null = null;
  private isPlaying = false;
  /** What the timeline last showed, to show again when it's zoomed or a range is chosen */
  private shown: Parameters<Timeline["update"]> | null = null;
  /** Where animations start and end, and which of them do, by index */
  private keyTimes = new Map<number, KeyTime[]>();
  private buildIndex = -1;

  constructor(private readonly props: TimelineProps) {
    this.element = createElement("section", { className: "timeline", ariaLabel: "Animations" }, [
      this.resizer,
      createElement("div", { className: "timeline-header" }, [
        this.playButton,
        this.clock,
        this.builds,
        this.summary,
        props.addBuildButton,
        this.videoTrack.rangeInfo,
        createElement("span", { className: "spacer" }),
        this.zoomControls,
        props.addPartButton,
        this.toggle,
      ]),
      this.empty,
      this.tracks,
    ]);
    this.dragging = new TimelineDragging(this.element);
    this.ruler.addEventListener("pointerdown", (event) => this.startSeeking(event));
    this.tracks.addEventListener("wheel", (event) => this.view.onWheel(event), { passive: false });
    // Dropping part of a build here gives it a build of its own
    this.dragging.addDropping(props.addBuildButton, ({ index, type }) =>
      type === "part"
        ? { className: "drop-inside", onDrop: () => props.onMovePartToBuild(index, null) }
        : null,
    );
  }

  /** Says which list in the timeline something is in, if it's in either: the builds or their parts. */
  findList(target: EventTarget | null): "builds" | "parts" | null {
    return !(target instanceof Node)
      ? null
      : this.builds.contains(target)
        ? "builds"
        : this.rows.contains(target)
          ? "parts"
          : null;
  }

  setLayout(layout: TimelineLayout): void {
    this.layout = layout;
    this.element.classList.toggle("collapsed", !layout.isVisible);
    this.element.style.height = layout.isVisible ? `${this.limitHeight(layout.height)}px` : "";
    this.resizer.hidden = !layout.isVisible;
    this.toggle.title = layout.isVisible ? "Hide the timeline (A)" : "Show the timeline (A)";
    this.toggle.ariaLabel = layout.isVisible ? "Hide the timeline" : "Show the timeline";
    this.toggle.ariaExpanded = String(layout.isVisible);
  }

  private limitHeight(height: number): number {
    return Math.max(MINIMUM_HEIGHT, Math.min(height, window.innerHeight * MAXIMUM_PROPORTION));
  }

  private startResizing(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const { height } = this.element.getBoundingClientRect();
    let newHeight = height;
    followPointer(event, this.resizer, {
      onMove: (_, distance) => {
        newHeight = height - distance;
        this.element.style.height = `${this.limitHeight(newHeight)}px`;
      },
      onFinish: (hasMoved) => hasMoved && this.finishResizing(newHeight),
      onCancel: () => this.setLayout(this.layout),
    });
  }

  private finishResizing(height: number): void {
    this.props.onChangeLayout(
      height < MINIMUM_HEIGHT * 0.75
        ? { isVisible: false }
        : { height: Math.round(this.limitHeight(height)) },
    );
    // It may have been made smaller before it was hidden
    this.setLayout(this.layout);
  }

  /** Shows a slide of a video, or an ordinary slide if it's null. Call before `update`. */
  setVideo(video: TimelineVideo | null): void {
    this.videoTrack.video = video;
    this.element.classList.toggle("video", video !== null);
    this.showPlayhead();
  }

  update(
    builds: TimelineBuild[],
    buildIndex: number,
    parts: TimelinePart[],
    activePartIndex: number | null,
  ): void {
    this.shown = [builds, buildIndex, parts, activePartIndex];
    const { scrollTop } = this.tracks;
    const focusedList = this.findList(document.activeElement);
    this.builds.replaceChildren(
      ...[{ label: "Start", canMove: false }, ...builds].map((build, index) =>
        this.createBuild(build, index, index === buildIndex),
      ),
    );
    const { video } = this.videoTrack;
    // A slide in a video usually has one build, which plays as the audio goes on
    const showsBuilds = video === null ? builds.length > 0 : builds.length > 1;
    this.builds.hidden = !showsBuilds;
    this.summary.hidden = showsBuilds;
    this.summary.textContent =
      video === null
        ? "No animations"
        : `Slide ${video.slideIndex + 1} · ${this.getTimeText(0)}–${this.getTimeText(video.slideDuration)}`;
    this.props.addBuildButton.hidden = video !== null && builds.length > 0;
    if (buildIndex !== this.buildIndex) {
      this.buildIndex = buildIndex;
      this.builds.children[buildIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    this.canPlayTransition = buildIndex === 0 && this.hasTransition;
    this.playButton.disabled = parts.length === 0 && video === null && !this.canPlayTransition;
    this.updatePlayButton();
    this.props.addPartButton.hidden = buildIndex === 0;
    this.tracks.hidden = parts.length === 0 && video === null;
    this.empty.hidden = parts.length > 0 || video !== null;
    this.empty.textContent = builds.length === 0 ? "This slide has no animations." : "";
    // In a video, times are since the slide started, rather than since the build did
    const offset = video?.buildOffset ?? 0;
    parts = parts.map((part) => ({
      ...part,
      base: part.base + offset,
      start: part.start + offset,
      end: part.end + offset,
    }));
    const end = Math.max(...parts.map((part) => part.end), 0);
    this.view.setSpan(
      video === null
        ? Math.max(MINIMUM_SPAN, end * 1.15)
        : Math.max(MINIMUM_SPAN, Math.max(end, video.slideDuration) * 1.08),
    );
    this.ruler.replaceChildren(...this.view.createTicks(), ...this.videoTrack.createMarkerTicks());
    this.keyTimes = getKeyTimes(parts);
    this.videoTrack.update(parts, this.keyTimes);
    this.updateRows(parts, activePartIndex);
    this.tracks.scrollTop = scrollTop;
    if (focusedList !== null) {
      // The Delete key depends on the same list still being what's in use
      const list = focusedList === "parts" ? this.rows : this.builds;
      list.querySelector<HTMLElement>("[aria-current]")?.focus({ preventScroll: true });
    }
    this.showPlayhead();
  }

  /** Lists the parts of the build, or only what happens in the chosen part of the slide. */
  private updateRows(parts: TimelinePart[], activePartIndex: number | null): void {
    const range = this.videoTrack.listedRange;
    const listed = parts
      .map((part, index) => ({ part, index }))
      .filter(({ part }) => range === null || (part.end >= range.start && part.start <= range.end));
    this.rows.replaceChildren(
      ...listed.map(({ index, part }) => this.createPart(part, index, index === activePartIndex)),
      ...(range !== null && listed.length === 0 && parts.length > 0
        ? [
            createElement("li", { className: "range-empty" }, [
              `Nothing happens between ${this.getTimeText(range.start)} and ${this.getTimeText(range.end)}.`,
            ]),
          ]
        : []),
    );
  }

  /** Writes a time in the header, which in a video is the time in the whole video, like 1:05.25. */
  private getTimeText(time: number): string {
    return this.videoTrack.video === null ? getTimeText(time) : this.videoTrack.getClockText(time);
  }

  /** Shows how far through the build the slide is, or hides it if the time is null. */
  showTime(time: number | null): void {
    this.playheadTime = time;
    // While zoomed in, the timeline follows the playhead
    if (time !== null) {
      this.view.follow(time);
    }
    this.showPlayhead();
  }

  private showPlayhead(): void {
    const time = this.playheadTime;
    const { end, start } = this.view.get();
    this.playhead.hidden = time === null || time < start || time > end;
    this.playhead.style.left = this.view.getPosition(time ?? 0);
    // The time is only worth showing in a video, where it's lined up with the soundtrack
    this.clock.hidden = time === null || this.videoTrack.video === null;
    if (time !== null) {
      this.clock.textContent = getClockText(time);
      this.clock.title =
        "The playhead’s time since the slide started. Click to copy it in milliseconds.";
    }
  }

  /** Copies the playhead's time since the slide started, in milliseconds, as it's shown. */
  private copyClock(): void {
    const { clock, playheadTime } = this;
    if (playheadTime === null || this.videoTrack.video === null) {
      return;
    }
    const milliseconds = Math.max(Math.round(playheadTime / 10) * 10, 0);
    void copyText(String(milliseconds)).then((isCopied) => {
      if (isCopied) {
        clock.classList.add("copied");
        setTimeout(() => clock.classList.remove("copied"), 600);
      }
    });
  }

  /** Sets whether the slide has a transition, which plays before its first build. */
  setTransition(hasTransition: boolean): void {
    this.hasTransition = hasTransition;
  }

  /** Shows whether a video is playing, which the play button pauses. */
  setPlaying(isPlaying: boolean): void {
    this.isPlaying = isPlaying;
    this.updatePlayButton();
  }

  private updatePlayButton(): void {
    const isVideo = this.videoTrack.video !== null;
    const isPausing = isVideo && this.isPlaying;
    const [title, label] = !isVideo
      ? this.canPlayTransition
        ? ["Play this slide’s transition (R)", "Play this slide’s transition"]
        : ["Play this build (R)", "Play this build"]
      : isPausing
        ? ["Pause (Space)", "Pause"]
        : this.videoTrack.range !== null
          ? ["Play the chosen part (Space)", "Play the chosen part"]
          : ["Play from the playhead (Space), or from the slide’s start (R)", "Play"];
    this.playButton.title = title;
    this.playButton.ariaLabel = label;
    this.playButton.replaceChildren(createIcon(isPausing ? "pause" : "play"));
  }

  /** The part of the slide that's chosen, to play just that part, if one is. */
  get range(): TimeRange | null {
    return this.videoTrack.range;
  }

  clearRange(): void {
    this.videoTrack.clearRange();
  }

  /** Shows all of the timeline again and forgets the chosen range, like for another slide. */
  reset(): void {
    this.view.reset();
    this.videoTrack.reset();
  }

  /** Draws the timeline again, as it was last shown. */
  private render(): void {
    if (this.shown !== null) {
      this.update(...this.shown);
    }
  }

  /**
   * Returns times that dragging snaps to: the start, the playhead, where animations start and end,
   * and in a video, markers and the slide's end.
   */
  private getSnapTargets(): number[] {
    return [
      0,
      ...(this.playheadTime === null ? [] : [this.playheadTime]),
      ...this.keyTimes.keys(),
      ...this.videoTrack.snapTargets,
    ];
  }

  private createBuild(
    { canMove, label }: TimelineBuild,
    index: number,
    isCurrent: boolean,
  ): HTMLElement {
    const button = createElement(
      "button",
      {
        ariaCurrent: isCurrent ? "true" : null,
        draggable: canMove,
        title: index === 0 ? "Before any builds" : `Build ${index}: ${label}`,
        onclick: () => this.props.onSelectBuild(index),
      },
      [index === 0 ? "Start" : String(index)],
    );
    const element = createElement("li", {}, [button]);
    this.dragging.addDragging(button, { type: "build", index }, label);
    this.dragging.addDropping(element, (dragged) => {
      if (index === 0 || dragged.index === (dragged.type === "build" ? index : -1)) {
        return null;
      }
      return dragged.type === "build"
        ? {
            className: index < dragged.index ? "drop-before" : "drop-after",
            onDrop: () => this.props.onMoveBuild(dragged.index, index),
          }
        : index === this.buildIndex
          ? null
          : {
              className: "drop-inside",
              onDrop: () => this.props.onMovePartToBuild(dragged.index, index),
            };
    });
    return element;
  }

  private createPart(part: TimelinePart, index: number, isActive: boolean): HTMLElement {
    const { canMove, end, kind, label, name, start, timings } = part;
    const text = getPartText(part);
    const button = createElement(
      "button",
      {
        ariaCurrent: isActive ? "true" : null,
        className: "part-label",
        draggable: canMove,
        title: text,
        onclick: () => this.props.onSelectPart(index),
      },
      [createElement("b", {}, [name]), label],
    );
    const time = createElement("span", {}, [
      kind === "change" ? "" : getTimeText(end - start),
    ] satisfies Child[]);
    const bar = createElement("div", { className: `bar ${kind}`, title: text }, [time]);
    const edge = createElement("div", { className: "edge", title: "Change how long this takes" });
    if (timings.includes("duration")) {
      bar.append(edge);
    }
    bar.classList.toggle("movable", timings.includes("delay"));
    const showTimes = (newStart: number, newEnd: number) => {
      bar.style.left = this.view.getPosition(newStart);
      bar.style.width = this.view.getWidth(newEnd - newStart);
      if (kind !== "change") {
        time.textContent = getTimeText(newEnd - newStart);
      }
    };
    showTimes(start, end);
    bar.addEventListener("pointerdown", (event) => {
      // Dragging doesn't focus anything, but the Delete key needs to know the part is in use
      button.focus({ preventScroll: true });
      this.startTiming(event, part, index, bar, event.target === edge, showTimes);
    });

    const element = createElement("li", {}, [
      button,
      createElement("div", { className: "track" }, [bar]),
    ]);
    this.dragging.addDragging(button, { type: "part", index }, text);
    this.dragging.addDropping(element, (dragged) =>
      dragged.type === "build" || dragged.index === index
        ? null
        : {
            className: index < dragged.index ? "drop-before" : "drop-after",
            onDrop: () => this.props.onMovePart(dragged.index, index),
          },
    );
    return element;
  }

  /**
   * Takes the focus from outside the timeline, since the pointer doesn't move it here. Otherwise
   * keys like Space go to whatever was clicked before, like a field in the panel.
   */
  private releaseFocus(): void {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && !this.element.contains(focused)) {
      focused.blur();
    }
  }

  /** Follows the pointer to change when something happens, and then saves it. */
  private startTiming(
    event: PointerEvent,
    { base, end, start, timings }: TimelinePart,
    index: number,
    bar: HTMLElement,
    isEdge: boolean,
    showTimes: (start: number, end: number) => void,
  ): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const key = isEdge ? "duration" : "delay";
    const initialValue = isEdge ? end - start : start - base;
    const scale = this.view.getScale();
    // Its own start and end move with it, so they aren't anything to snap to
    const targets = this.getSnapTargets().filter((target) => target !== start && target !== end);
    let value = initialValue;
    followPointer(event, bar, {
      onMove: (distance) => {
        if (!timings.includes(key)) {
          return;
        }
        const time = initialValue + distance * scale;
        // The start or end snaps to what's near it, like markers where something was heard
        const origin = isEdge ? start : base;
        const snapped = snapTime(origin + time, targets, SNAP_DISTANCE * scale);
        value =
          snapped === null
            ? Math.max(isEdge ? TIME_STEP : 0, Math.round(time / TIME_STEP) * TIME_STEP)
            : Math.max(isEdge ? 1 : 0, Math.round(snapped - origin));
        showTimes(
          isEdge ? start : base + value,
          isEdge ? start + value : base + value + end - start,
        );
      },
      onFinish: (hasMoved) => {
        if (hasMoved && value !== initialValue) {
          this.props.onChangeTiming(index, { key, value });
        } else {
          showTimes(start, end);
          this.props.onSelectPart(index);
        }
      },
      onCancel: () => showTimes(start, end),
    });
  }

  private startSeeking(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.releaseFocus();
    const seek = (distance: number) =>
      this.props.onSeek(this.view.getTimeAt(event.clientX + distance));
    seek(0);
    const stop = () => this.props.onSeek(null);
    followPointer(event, this.ruler, { onMove: seek, onFinish: stop, onCancel: stop });
  }
}
