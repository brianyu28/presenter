import { createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";
import { getClockText, getPartText, getTimeText } from "./animations";
import type { Waveform } from "./AudioTrack";
import type { TimelinePart, TimelineVideo } from "./Timeline";
import { followPointer, KeyTime, SNAP_DISTANCE, snapTime, TIME_STEP } from "./timelineInput";
import type { TimelineView, TimeRange } from "./timelineView";

interface VideoTrackProps {
  readonly view: TimelineView;
  /** Times that dragging snaps to, including the ones on this track */
  readonly getSnapTargets: () => number[];
  /** Shows the slide at a time since its first build started */
  readonly onSeek: (time: number) => void;
  /** Goes to a time in the video, which can be on another slide */
  readonly onSeekVideo: (videoTime: number) => void;
  readonly onRemoveMarker: (videoTime: number) => void;
  /** Changes how long the slide lasts, and whether the slides after it move too */
  readonly onChangeSlideDuration: (duration: number, keepLaterSlides: boolean) => void;
  readonly onSelectPart: (partIndex: number) => void;
  /** Called when the chosen part of the slide changes, to show what happens in it */
  readonly onChangeRange: () => void;
  /** Takes the focus from outside of the timeline, since pressing the pointer doesn't */
  readonly releaseFocus: () => void;
}

/**
 * What the timeline shows for a slide in a video: the audio's waveform, diamonds where animations
 * start and end, markers, where the slide ends, and part of the slide that's chosen to play.
 */
export class VideoTrack {
  private readonly audioCanvas = createElement("canvas", { className: "waveform" });
  /** Diamonds where animations start and end, to see and go to them */
  private readonly keypoints = createElement("div", { className: "keypoints" });
  private readonly rangeHandles = (["start", "end"] as const).map((edge) =>
    createElement("div", {
      className: "range-handle",
      title: "Drag to change the chosen part",
      onpointerdown: (event) => this.startMovingRangeEdge(event, edge),
    }),
  );
  private readonly audioTrack = createElement("div", { className: "track" }, [
    this.audioCanvas,
    this.keypoints,
    ...this.rangeHandles,
  ]);
  private readonly label = createElement("b");
  readonly audioRow = createElement("div", { className: "audio-row", hidden: true }, [
    createElement(
      "span",
      {
        className: "part-label",
        title: "Drag over the track to choose part of the slide, to play just that part",
      },
      [this.label],
    ),
    this.audioTrack,
  ]);
  /** Lines across all of the tracks, for markers, the slide's end, and the chosen part */
  readonly marks = createElement("div", { className: "video-marks", hidden: true });
  private readonly rangeBand = createElement("div", { className: "range-band", hidden: true });
  private readonly rangeText = createElement("span", {
    title: "Space plays just this part of the slide",
  });
  private readonly filterButton = createElement(
    "button",
    {
      className: "icon-button",
      title: "Only list the animations in this part of the slide",
      ariaLabel: "Only list the animations in this part",
      onclick: () => {
        this.isFiltering = !this.isFiltering;
        this.props.onChangeRange();
      },
    },
    [createIcon("filter")],
  );
  readonly rangeInfo = createElement("span", { className: "range-info", hidden: true }, [
    this.rangeText,
    this.filterButton,
    createElement(
      "button",
      {
        className: "icon-button",
        title: "Stop choosing part of the slide (Escape)",
        ariaLabel: "Clear the chosen part",
        onclick: () => this.clearRange(),
      },
      [createIcon("close")],
    ),
  ]);

  /** The slide in a video, or null for an ordinary presentation */
  video: TimelineVideo | null = null;
  /** Part of the slide that's chosen, to play just that part and to see what happens in it */
  private chosenRange: TimeRange | null = null;
  /** Whether only what happens in the chosen part is listed */
  private isFiltering = true;
  /** The last diamond that was clicked, to go to each of the animations at it in turn */
  private lastKeypoint: { time: number; count: number } | null = null;

  constructor(private readonly props: VideoTrackProps) {
    this.audioTrack.addEventListener("pointerdown", (event) => this.startChoosingRange(event));
    new ResizeObserver(() => this.drawWaveform()).observe(this.audioCanvas);
    // Clicking anything but a diamond starts going through the animations at one again
    window.addEventListener(
      "pointerdown",
      ({ target }) => {
        if (!(target instanceof Element && target.closest(".keypoint") !== null)) {
          this.lastKeypoint = null;
        }
      },
      { capture: true },
    );
  }

  /** The part of the slide that's chosen, to play just that part, if one is. */
  get range(): TimeRange | null {
    return this.video === null ? null : this.chosenRange;
  }

  /** The part of the slide that the list of animations is limited to, if it is. */
  get listedRange(): TimeRange | null {
    return this.isFiltering ? this.range : null;
  }

  /** Times on this track that dragging snaps to: the slide's end and markers. */
  get snapTargets(): number[] {
    const { video } = this;
    return video === null
      ? []
      : [video.slideDuration, ...video.markers.map((marker) => marker - video.slideStart)];
  }

  /** Forgets the chosen range, like for another slide. */
  reset(): void {
    this.chosenRange = null;
    this.lastKeypoint = null;
  }

  clearRange(): void {
    this.setRange(null);
  }

  private setRange(range: TimeRange | null): void {
    this.chosenRange = range;
    this.props.onChangeRange();
  }

  /** Shows the slide's part of the video, with diamonds where its animations start and end. */
  update(parts: readonly TimelinePart[], keyTimes: ReadonlyMap<number, readonly KeyTime[]>): void {
    const { video } = this;
    this.audioRow.hidden = video === null;
    this.marks.hidden = video === null;
    if (video === null) {
      this.rangeInfo.hidden = true;
      return;
    }
    const { view } = this.props;
    this.label.textContent = video.audioStart === null ? "Video" : "Audio";

    // Where the slide ends, which can be dragged, and markers where things were heard
    const pastEnd = createElement("div", { className: "past-end" });
    pastEnd.style.left = view.getPosition(video.slideDuration);
    const endLine = createElement("div", {
      className: "slide-end",
      title:
        "Drag to change how long this slide lasts, which moves the slides after it. Hold Option to keep the slides after it where they are.",
      onpointerdown: (event) => this.startChangingDuration(event, endLine),
    });
    endLine.style.left = view.getPosition(video.slideDuration);
    const markers = video.markers.map((marker) => {
      const line = createElement("div", { className: "marker-line" });
      line.style.left = view.getPosition(marker - video.slideStart);
      return line;
    });
    this.marks.replaceChildren(this.rangeBand, pastEnd, ...markers, endLine);
    this.updateKeypoints(parts, keyTimes);
    this.showRange(this.range);
    this.updateRangeInfo();
    this.drawWaveform();
  }

  /** Writes a time since the slide started as a time in the video, like a clock does. */
  getClockText(time: number): string {
    return getClockText((this.video?.slideStart ?? 0) + time);
  }

  /** Creates marks on the ruler for the markers, to go to them or remove them. */
  createMarkerTicks(): HTMLElement[] {
    const { video } = this;
    if (video === null) {
      return [];
    }
    const { view } = this.props;
    const { end, start } = view.get();
    return video.markers
      .filter((marker) => marker >= video.slideStart + start && marker <= video.slideStart + end)
      .map((marker) => {
        const tick = createElement("button", {
          className: "marker",
          title: `Marker at ${getClockText(marker)}. Click to go to it, or right-click to remove it.`,
          ariaLabel: `Marker at ${getClockText(marker)}`,
          onpointerdown: (event) => event.stopPropagation(),
          onclick: () => this.props.onSeekVideo(marker),
          oncontextmenu: (event) => {
            event.preventDefault();
            this.props.onRemoveMarker(marker);
          },
        });
        tick.style.left = view.getPosition(marker - video.slideStart);
        return tick;
      });
  }

  /** Draws the audio's waveform for the part of the video that the timeline shows. */
  private drawWaveform(): void {
    const canvas = this.audioCanvas;
    const { video } = this;
    const { clientHeight, clientWidth } = canvas;
    if (video === null || clientWidth === 0) {
      return;
    }
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(clientWidth * scale);
    canvas.height = Math.round(clientHeight * scale);
    const context = canvas.getContext("2d");
    if (context !== null && video.waveform !== null) {
      context.fillStyle = getComputedStyle(canvas).color;
      const { end, start } = this.props.view.get();
      const from = (video.audioStart ?? 0) + video.slideStart + start;
      drawWaveform(context, video.waveform, { start: from, end: from + end - start });
    }
  }

  /** Puts a diamond on the audio where each animation starts and ends, one for each time. */
  private updateKeypoints(
    parts: readonly TimelinePart[],
    keyTimes: ReadonlyMap<number, readonly KeyTime[]>,
  ): void {
    const { view } = this.props;
    const { end: viewEnd, start: viewStart } = view.get();
    this.keypoints.replaceChildren(
      ...[...keyTimes]
        .filter(([time]) => time >= viewStart && time <= viewEnd)
        .sort(([a], [b]) => a - b)
        .map(([time, entries]) => {
          const lines = entries.map(
            ({ index, isStart }) => `${isStart ? "Starts" : "Ends"}: ${getPartText(parts[index]!)}`,
          );
          const button = createElement("button", {
            className: "keypoint",
            title: `${getTimeText(time)}\n${lines.join("\n")}`,
            ariaLabel: `${getTimeText(time)}: ${lines.join(", ")}`,
            onpointerdown: (event) => event.stopPropagation(),
            onclick: () => this.goToKeypoint(time, entries),
          });
          button.style.left = view.getPosition(time);
          return button;
        }),
    );
  }

  /**
   * Selects the animation that starts or ends at a diamond, and moves the playhead there. Clicking
   * it again selects the next animation there, if there are several.
   */
  private goToKeypoint(time: number, entries: readonly KeyTime[]): void {
    const count = this.lastKeypoint?.time === time ? this.lastKeypoint.count + 1 : 0;
    this.lastKeypoint = { time, count };
    this.props.onSeek(time);
    this.props.onSelectPart(entries[count % entries.length]!.index);
  }

  /** Shows a part of the slide across the timeline, or hides it if it's null. */
  private showRange(range: TimeRange | null): void {
    const { view } = this.props;
    this.rangeBand.hidden = range === null;
    for (const [index, handle] of this.rangeHandles.entries()) {
      handle.hidden = range === null;
      handle.style.left =
        range === null ? "" : view.getPosition(index === 0 ? range.start : range.end);
    }
    if (range !== null) {
      this.rangeBand.style.left = view.getPosition(range.start);
      this.rangeBand.style.width = view.getWidth(range.end - range.start);
    }
  }

  private updateRangeInfo(): void {
    const { range } = this;
    this.rangeInfo.hidden = range === null;
    if (range !== null) {
      this.rangeText.textContent = `${this.getClockText(range.start)}–${this.getClockText(range.end)}`;
      this.filterButton.ariaPressed = String(this.isFiltering);
    }
  }

  /** Returns a time moved to whatever's nearest, if it's close enough, or else null. */
  private snap(time: number, ignored: readonly number[] = []): number | null {
    const { view } = this.props;
    const targets = this.props.getSnapTargets().filter((target) => !ignored.includes(target));
    return snapTime(time, targets, SNAP_DISTANCE * view.getScale());
  }

  /**
   * Dragging across the audio chooses part of the slide, to play just that part and to list what
   * happens in it. Clicking goes to a time, and stops choosing part of the slide.
   */
  private startChoosingRange(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.props.releaseFocus();
    const { view } = this.props;
    const getTime = (clientX: number) => {
      const time = view.getTimeAt(clientX);
      return this.snap(time) ?? time;
    };
    const from = getTime(event.clientX);
    this.followRange(event, from, getTime, () => {
      this.chosenRange = null;
      this.props.onSeek(from);
      this.props.onChangeRange();
    });
  }

  /** Dragging either edge of the chosen part of the slide changes it. */
  private startMovingRangeEdge(event: PointerEvent, edge: "start" | "end"): void {
    const { range } = this;
    if (event.button !== 0 || range === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const { view } = this.props;
    const getTime = (clientX: number) => {
      const time = view.getTimeAt(clientX);
      return this.snap(time) ?? time;
    };
    // The other edge stays where it is
    const from = edge === "start" ? range.end : range.start;
    this.followRange(event, from, getTime, () => this.props.onChangeRange());
  }

  /**
   * Follows the pointer to choose part of the slide, from a time to wherever it's let go. A click
   * does something else instead.
   */
  private followRange(
    event: PointerEvent,
    from: number,
    getTime: (clientX: number) => number,
    onClick: () => void,
  ): void {
    let range: TimeRange = { start: from, end: from };
    followPointer(event, event.currentTarget as HTMLElement, {
      onMove: (distance) => {
        const to = getTime(event.clientX + distance);
        range = { start: Math.min(from, to), end: Math.max(from, to) };
        this.showRange(range);
      },
      onFinish: (hasMoved) => {
        if (!hasMoved) {
          onClick();
        } else if (range.end - range.start >= TIME_STEP) {
          this.setRange(range);
          this.props.onSeek(range.start);
        } else {
          this.clearRange();
        }
      },
      onCancel: () => this.props.onChangeRange(),
    });
  }

  /** Follows the pointer to change how long the slide lasts, and then saves it. */
  private startChangingDuration(event: PointerEvent, line: HTMLElement): void {
    const { video } = this;
    if (event.button !== 0 || video === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const { view } = this.props;
    const scale = view.getScale();
    const initial = video.slideDuration;
    let value = initial;
    followPointer(event, line, {
      onMove: (distance) => {
        const time = initial + distance * scale;
        const snapped = this.snap(time, [initial]);
        // Snapping can be to the slide's start, or to something before it
        value = Math.max(TIME_STEP, snapped ?? Math.round(time / TIME_STEP) * TIME_STEP);
        line.style.left = view.getPosition(value);
      },
      onFinish: (hasMoved) => {
        if (hasMoved && value !== initial) {
          this.props.onChangeSlideDuration(Math.round(value), event.altKey);
        } else {
          line.style.left = view.getPosition(initial);
        }
      },
      onCancel: () => (line.style.left = view.getPosition(initial)),
    });
  }
}

/** Draws part of a waveform across a canvas, in the context's fill color. */
function drawWaveform(
  context: CanvasRenderingContext2D,
  waveform: Waveform,
  /** In milliseconds since the audio's start */
  { end, start }: TimeRange,
): void {
  const { height, width } = context.canvas;
  const middle = height / 2;
  for (let x = 0; x < width; x++) {
    const from = start + (x / width) * (end - start);
    const to = start + ((x + 1) / width) * (end - start);
    const first = Math.max(0, Math.floor((from / 1000) * waveform.peaksPerSecond));
    const last = Math.min(waveform.highs.length, Math.ceil((to / 1000) * waveform.peaksPerSecond));
    let high = 0;
    let low = 0;
    for (let peak = first; peak < last; peak++) {
      high = Math.max(high, waveform.highs[peak]!);
      low = Math.min(low, waveform.lows[peak]!);
    }
    context.fillRect(x, middle - high * middle, 1, Math.max(1, (high - low) * middle));
  }
}
