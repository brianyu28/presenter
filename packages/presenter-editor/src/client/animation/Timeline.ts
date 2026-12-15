import { getTimeText } from "./animations";
import { Child, createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";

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
/** The shortest time that the timeline shows, so that short animations aren't stretched out. */
const MINIMUM_SPAN = 1500;
/** Times are rounded to this when they're dragged, in milliseconds. */
const TIME_STEP = 50;
const DRAG_THRESHOLD = 3;
const TICK_STEPS = [250, 500, 1000, 2000, 5000, 10_000, 30_000, 60_000];
const MAX_TICK_COUNT = 8;

/** Shows a slide's builds, and what happens in the current one. */
export class Timeline {
  private readonly builds = createElement("ol", { className: "builds" });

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
  private readonly playButton = createElement(
    "button",
    {
      className: "icon-button play-build",
      title: "Play this build (R)",
      ariaLabel: "Play this build",
      onclick: () => this.props.onPlay(),
    },
    [createIcon("play")],
  );
  private readonly ruler = createElement("div", { className: "ruler" });
  private readonly rows = createElement("ol", { className: "parts" });
  private readonly playhead = createElement("div", { className: "playhead", hidden: true });
  private readonly tracks = createElement("div", { className: "tracks" }, [
    this.ruler,
    this.rows,
    createElement("div", { className: "playhead-area" }, [this.playhead]),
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

  private span = MINIMUM_SPAN;
  private buildIndex = -1;
  /** What's being dragged, which is either a build or part of the current one */
  private dragged: { type: "build" | "part"; index: number } | null = null;

  constructor(private readonly props: TimelineProps) {
    this.element = createElement("section", { className: "timeline", ariaLabel: "Animations" }, [
      this.resizer,
      createElement("div", { className: "timeline-header" }, [
        this.playButton,
        this.builds,
        this.summary,
        props.addBuildButton,
        createElement("span", { className: "spacer" }),
        props.addPartButton,
        this.toggle,
      ]),
      this.empty,
      this.tracks,
    ]);
    this.ruler.addEventListener("pointerdown", (event) => this.startSeeking(event));
    // Dropping part of a build here gives it a build of its own
    this.addDropping(props.addBuildButton, ({ index, type }) =>
      type === "part"
        ? { className: "drop-inside", onDrop: () => props.onMovePartToBuild(index, null) }
        : null,
    );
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
    const resize = (_: number, distance: number) => {
      newHeight = height - distance;
      this.element.style.height = `${this.limitHeight(newHeight)}px`;
    };
    this.follow(
      event,
      this.resizer,
      resize,
      (hasMoved) => hasMoved && this.finishResizing(newHeight),
      () => this.setLayout(this.layout),
    );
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

  update(
    builds: TimelineBuild[],
    buildIndex: number,
    parts: TimelinePart[],
    activePartIndex: number | null,
  ): void {
    const { scrollTop } = this.tracks;
    const hadFocus = this.element.contains(document.activeElement);
    this.builds.replaceChildren(
      ...[{ label: "Start", canMove: false }, ...builds].map((build, index) =>
        this.createBuild(build, index, index === buildIndex),
      ),
    );
    this.builds.hidden = builds.length === 0;
    this.summary.hidden = builds.length > 0;
    this.summary.textContent = "No animations";
    if (buildIndex !== this.buildIndex) {
      this.buildIndex = buildIndex;
      this.builds.children[buildIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    this.playButton.disabled = parts.length === 0;
    this.props.addPartButton.hidden = buildIndex === 0;
    this.tracks.hidden = parts.length === 0;
    this.empty.hidden = parts.length > 0;
    this.empty.textContent =
      builds.length === 0
        ? "This slide doesn’t have any animations. Select an object, then add a build to animate it."
        : "";
    const end = Math.max(...parts.map((part) => part.end), 0);
    this.span = Math.max(MINIMUM_SPAN, end * 1.15);
    this.ruler.replaceChildren(...this.createTicks());
    this.rows.replaceChildren(
      ...parts.map((part, index) => this.createPart(part, index, index === activePartIndex)),
    );
    this.tracks.scrollTop = scrollTop;
    if (hadFocus) {
      // The Delete key depends on this still being what's in use
      const active = this.rows.querySelector<HTMLElement>("[aria-current]");
      (active ?? this.builds.querySelector<HTMLElement>("[aria-current]"))?.focus({
        preventScroll: true,
      });
    }
  }

  /** Shows how far through the build the slide is, or hides it if the time is null. */
  showTime(time: number | null): void {
    this.playhead.hidden = time === null;
    this.playhead.style.left = this.getPosition(time ?? 0);
  }

  private getPosition(time: number): string {
    return `${Math.min(100, (time / this.span) * 100)}%`;
  }

  private createTicks(): HTMLElement[] {
    const step =
      TICK_STEPS.find((candidate) => this.span / candidate <= MAX_TICK_COUNT) ?? TICK_STEPS.at(-1)!;
    const times = Array.from({ length: Math.floor(this.span / step) + 1 }, (_, i) => i * step);
    return times.map((time) => {
      const tick = createElement("span", {}, [getTimeText(time)]);
      tick.style.left = this.getPosition(time);
      return tick;
    });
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
    this.addDragging(button, { type: "build", index }, label);
    this.addDropping(element, (dragged) => {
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
    const text = label === "" ? name : `${name} – ${label}`;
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
      bar.style.left = this.getPosition(newStart);
      bar.style.width = this.getPosition(newEnd - newStart);
      if (kind !== "change") {
        time.textContent = getTimeText(newEnd - newStart);
      }
    };
    showTimes(start, end);
    bar.addEventListener("pointerdown", (event) =>
      this.startTiming(event, part, index, bar, event.target === edge, showTimes),
    );

    const element = createElement("li", {}, [
      button,
      createElement("div", { className: "track" }, [bar]),
    ]);
    this.addDragging(button, { type: "part", index }, text);
    this.addDropping(element, (dragged) =>
      dragged.type === "build" || dragged.index === index
        ? null
        : {
            className: index < dragged.index ? "drop-before" : "drop-after",
            onDrop: () => this.props.onMovePart(dragged.index, index),
          },
    );
    return element;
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
    const scale = this.span / bar.parentElement!.getBoundingClientRect().width;
    let value = initialValue;
    this.follow(
      event,
      bar,
      (distance) => {
        if (!timings.includes(key)) {
          return;
        }
        const time = initialValue + distance * scale;
        value = Math.max(isEdge ? TIME_STEP : 0, Math.round(time / TIME_STEP) * TIME_STEP);
        showTimes(
          isEdge ? start : base + value,
          isEdge ? start + value : base + value + end - start,
        );
      },
      (hasMoved) => {
        if (hasMoved && value !== initialValue) {
          this.props.onChangeTiming(index, { key, value });
        } else {
          showTimes(start, end);
          this.props.onSelectPart(index);
        }
      },
      () => showTimes(start, end),
    );
  }

  private startSeeking(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const { left, width } = this.ruler.getBoundingClientRect();
    const seek = (distance: number) => {
      const proportion = (event.clientX + distance - left) / width;
      this.props.onSeek(Math.min(Math.max(proportion, 0), 1) * this.span);
    };
    seek(0);
    const stop = () => this.props.onSeek(null);
    this.follow(event, this.ruler, seek, stop, stop);
  }

  /** Follows how far the pointer has moved, until it's let go. */
  private follow(
    { clientX, clientY, pointerId }: PointerEvent,
    element: HTMLElement,
    onMove: (x: number, y: number) => void,
    onFinish: (hasMoved: boolean) => void,
    onCancel: () => void,
  ): void {
    const controller = new AbortController();
    const { signal } = controller;
    let hasMoved = false;
    element.setPointerCapture(pointerId);
    element.addEventListener(
      "pointermove",
      (event) => {
        const x = event.clientX - clientX;
        const y = event.clientY - clientY;
        hasMoved ||= Math.max(Math.abs(x), Math.abs(y)) > DRAG_THRESHOLD;
        if (hasMoved) {
          onMove(x, y);
        }
      },
      { signal },
    );
    const finish = (callback: () => void) => () => {
      controller.abort();
      callback();
    };
    element.addEventListener(
      "pointerup",
      finish(() => onFinish(hasMoved)),
      { signal },
    );
    element.addEventListener("pointercancel", finish(onCancel), { signal });
  }

  private addDragging(
    element: HTMLElement,
    dragged: NonNullable<Timeline["dragged"]>,
    text: string,
  ): void {
    element.addEventListener("dragstart", (event) => {
      this.dragged = dragged;
      this.element.classList.toggle("dragging-part", dragged.type === "part");
      event.dataTransfer?.setData("text/plain", text);
    });
    element.addEventListener("dragend", () => {
      this.dragged = null;
      this.element.classList.remove("dragging-part");
    });
  }

  /** Lets something be dropped on an element, if `getTarget` says what that would do. */
  private addDropping(
    element: HTMLElement,
    getTarget: (
      dragged: NonNullable<Timeline["dragged"]>,
    ) => { className: string; onDrop: () => void } | null,
  ): void {
    let className: string | null = null;
    const show = (newClassName: string | null) => {
      element.classList.remove(...(className === null ? [] : [className]));
      element.classList.add(...(newClassName === null ? [] : [newClassName]));
      className = newClassName;
    };
    element.addEventListener("dragover", (event) => {
      const target = this.dragged && getTarget(this.dragged);
      if (target) {
        event.preventDefault();
        show(target.className);
      }
    });
    element.addEventListener("dragleave", (event) => {
      if (!element.contains(event.relatedTarget as Node | null)) {
        show(null);
      }
    });
    element.addEventListener("drop", (event) => {
      event.preventDefault();
      show(null);
      (this.dragged && getTarget(this.dragged))?.onDrop();
    });
  }
}
