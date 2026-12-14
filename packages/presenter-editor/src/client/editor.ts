import "./editor.css";

import type { Anchor, BrowserCanvasRenderer, Presentation, Slide, SlideObject } from "presenter";

import type { Runtime, RuntimeHost } from "../runtime/runtime";
import {
  Component,
  ComponentCall,
  ComponentOption,
  HistoryState,
  Placement,
  PropertyTrace,
  SiteId,
  SiteInfo,
} from "../shared/protocol";
import { api } from "./api";
import { Child, createElement, isTyping } from "./dom";
import { Bounds, HitTester, isVisible, Point } from "./hitTesting";
import { getGrowthInPlace, getHandles, getResize, GetValue, Handle } from "./handles";
import { findItem, FoundItem } from "./lists";
import { createComponentList, createMenuButton } from "./menu";
import {
  getChildren,
  getHolder,
  getLabel,
  getObjectAtPath,
  getPathToObject,
  ObjectAnimation,
  ObjectPath,
} from "./objects";
import { createOptionInput } from "./optionInput";
import {
  EditSettings,
  getPropertySource,
  planEdit,
  PlannedEdit,
  PropertySource,
  Target,
} from "./planEdit";
import { createPropertyInput } from "./propertyInput";
import { getAvailableArea } from "./placement";
import { SlideList } from "./SlideList";
import { areEqual } from "./values";

/** A presentation that has loaded. It's replaced each time that the presentation's page reloads. */
interface Session {
  readonly runtime: Runtime;
  readonly renderer: BrowserCanvasRenderer;
  readonly presentation: Presentation;
  readonly hitTester: HitTester;
}

/** An edit that has been made, and that should take effect once the presentation reloads. */
interface PendingEdit {
  /** Whether the presentation is how the edit was meant to make it */
  readonly isCorrect: (session: Session) => boolean;
  /** What to show once the edit is finished, if it's not what was there before */
  readonly position?: { readonly slideIndex: number; readonly buildIndex: number };
  readonly selection?: ObjectPath | null;
  readonly timeout: number;
  /** Shows anything worth knowing about the edit once it's finished */
  readonly onFinish: () => void;
}

interface Selection {
  readonly path: ObjectPath;
  readonly object: SlideObject;
  /** The objects that contain this one, starting with the outermost */
  readonly parents: SlideObject[];
  /** How many objects are next to this one, including itself */
  readonly siblingCount: number;
}

/** A property that's shown with a new value before it's in the code. */
interface PreviewChange {
  readonly key: string;
  readonly props: Record<string, unknown>;
  readonly value: unknown;
  readonly initialValue: unknown;
}

interface Drag {
  readonly start: Point;
  readonly startBounds: Bounds | null;
  /** From a movement on the canvas to one in the object's coordinates */
  readonly toObject: DOMMatrix;
  readonly handle: Handle | null;
  readonly settings: EditSettings;
  properties: {
    key: string;
    props: Record<string, unknown>;
    initialValue: number;
    getValue: GetValue;
  }[];
  hasMoved: boolean;
}

/** Smallest movement that counts as a drag, in pixels on the screen. */
const DRAG_THRESHOLD = 3;
const DRAG_SETTINGS: EditSettings = { tolerance: 2, isRelative: true };
/** Resizing already chooses values that are round. */
const RESIZE_SETTINGS: EditSettings = { tolerance: 0.005, isRelative: true };
const INPUT_SETTINGS: EditSettings = { tolerance: 0.005, isRelative: false };
/** How far the arrow keys move an object, in its coordinates. */
const NUDGE = 10;
const LARGE_NUDGE = 100;
const NUDGE_DIRECTIONS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
/** How long to wait for more arrow keys before saving a movement. */
const NUDGE_DELAY = 350;
/** The smallest that an object can be on the screen and still have handles on every side. */
const MINIMUM_SIZE_FOR_HANDLES = 28;
/** How long to show a note about an edit for. */
const NOTE_DURATION = 10_000;
const RELOAD_TIMEOUT = 10_000;
/** How long to wait for another reload if an edit doesn't look right, since some are for older code. */
const RECHECK_DELAY = 500;
/** Longest time to show a picture of the slide before showing the page as it is, e.g. an error. */
const SNAPSHOT_TIMEOUT = 3000;
/** Longest time to keep showing a picture of the slide after the page is ready. */
const SNAPSHOT_DELAY = 100;

const POSITION_KEYS = [
  ["x", "y"],
  ["startX", "startY"],
  ["endX", "endY"],
] as const;
const HIDDEN_KEYS = new Set(["objectType", "description"]);
/** Components that have their own buttons, since they're used the most. */
const TOOLBAR_COMPONENTS = ["Text", "Rectangle", "Circle", "Line", "Arrow"];
/** How far to move a new object away from another one that's in the same place. */
const NEW_OBJECT_OFFSET = 60;
/** Options that components use for all of their object's own properties at once. */
const OBJECT_OPTIONS = new Set(["props", "groupProps", "gridProps"]);
const MAX_OFFSET_COUNT = 6;
/** The most options that a component can have without hiding the ones that aren't set. */
const MAX_SHORT_OPTION_COUNT = 8;
/** Slide options to show first. The rest are rarely used. */
const MAIN_SLIDE_OPTIONS = ["title", "notes"];
/** Properties that are rarely used, so are only listed if the code sets them. */
const MINOR_KEYS =
  /^(rotat|skew|scale|preview|drawn|lineSpacing|letterSpacing|length|font(Style|Weight|Variant))/;

class Editor implements RuntimeHost {
  private session: Session | null = null;
  private position = { slideIndex: 0, buildIndex: 0 };
  private selection: Selection | null = null;
  private infos: Map<SiteId, SiteInfo> = new Map();
  /** How objects and animations get each of their properties */
  private readonly traces = new WeakMap<object, Record<string, PropertyTrace>>();
  private pendingEdit: PendingEdit | null = null;
  private drag: Drag | null = null;
  /** How far the arrow keys have moved the selected object, until it's saved */
  private nudgeMovement = new DOMPoint(0, 0);
  private nudgeTimeout: number | null = null;
  /** Puts back properties that were changed to show an edit that hasn't been made yet */
  private previewChanges: PreviewChange[] = [];
  /** Whether an edit is being sent or waiting for the presentation to reload */
  private isBusy = false;
  private panelRequest = 0;
  private snapshotTimeout = 0;
  private noteTimeout = 0;
  /** Whether a message is about why the presentation is reloading, so should stay afterwards */
  private shouldKeepMessage = false;
  /** Whether edits can change libraries */
  private isEditingTemplate = false;
  private components: Component[] = [];

  private readonly slideList = new SlideList({
    onSelect: (index) => this.goTo(index, 0),
    onMove: (from, to) => void this.moveSlide(from, to),
  });
  private readonly imageInput = createElement("input", {
    type: "file",
    accept: "image/*",
    hidden: true,
    onchange: () => {
      const [file] = this.imageInput.files ?? [];
      if (file !== undefined) {
        void this.addImage(file);
      }
      this.imageInput.value = "";
    },
  });
  private readonly buildLabel = createElement("span", { className: "build" });
  private readonly undoButton = createElement(
    "button",
    { disabled: true, title: "Undo (⌘Z)", onclick: () => this.changeHistory("undo") },
    ["Undo"],
  );
  private readonly redoButton = createElement(
    "button",
    { disabled: true, title: "Redo (⇧⌘Z)", onclick: () => this.changeHistory("redo") },
    ["Redo"],
  );
  private readonly templateButton = createElement(
    "button",
    {
      hidden: true,
      title: "Change code in libraries, which other presentations could be using too",
      onclick: () => this.setEditingTemplate(!this.isEditingTemplate),
    },
    ["Edit template"],
  );
  private readonly frame = createElement("iframe", { title: "Presentation" });
  /** A picture of the slide, shown while the presentation reloads */
  private readonly snapshot = createElement("canvas", { className: "snapshot", hidden: true });
  private readonly outline = createElement("div", { className: "outline", hidden: true });
  private readonly hoverOutline = createElement("div", {
    className: "outline hover",
    hidden: true,
  });
  private readonly overlay = createElement("div", { className: "overlay" }, [
    this.hoverOutline,
    this.outline,
  ]);
  private readonly stage = createElement("div", { className: "stage" }, [
    this.frame,
    this.snapshot,
    this.overlay,
  ]);
  private readonly workspace = createElement("main", {}, [this.stage]);
  private readonly message = createElement("div", { className: "message", hidden: true });
  /** Says what an edit did, which can be ignored */
  private readonly note = createElement("div", { className: "message note", hidden: true });
  private readonly panel = createElement("aside");

  start(): void {
    window.__presenterEditorHost = this;
    document.body.append(
      createElement("header", {}, [
        createMenuButton("+ Slide", "Add a slide after this one", (close) =>
          this.createSlideMenu(close),
        ),
        createElement("span", { className: "separator" }),
        ...TOOLBAR_COMPONENTS.map((name) =>
          createElement(
            "button",
            { title: `Add ${name.toLowerCase()}`, onclick: () => void this.addToolbarObject(name) },
            [name],
          ),
        ),
        createElement("button", { title: "Add an image", onclick: () => this.imageInput.click() }, [
          "Image",
        ]),
        createMenuButton("Component ▾", "Add a component from a library", (close) =>
          this.createComponentMenu(close),
        ),
        createElement("span", { className: "separator" }),
        createElement("button", { title: "Previous build (←)", onclick: () => this.step(-1) }, [
          "‹",
        ]),
        this.buildLabel,
        createElement("button", { title: "Next build (→)", onclick: () => this.step(1) }, ["›"]),
        createElement("span", { className: "spacer" }),
        this.templateButton,
        this.undoButton,
        this.redoButton,
      ]),
      createElement("div", { className: "columns" }, [
        this.slideList.element,
        this.workspace,
        this.panel,
      ]),
      this.message,
      this.note,
      this.imageInput,
    );
    this.frame.src = document.body.dataset["presentation"] ?? "/";
    this.showMessage("Loading presentation…");

    new ResizeObserver(() => this.layOut()).observe(this.workspace);
    this.overlay.addEventListener("pointerdown", (event) => this.onPointerDown(event));
    this.overlay.addEventListener("pointermove", (event) => this.onPointerMove(event));
    this.overlay.addEventListener("pointerup", () => this.finishDrag());
    this.overlay.addEventListener("pointercancel", () => this.cancelDrag());
    this.overlay.addEventListener("pointerleave", () => this.showHover(null));
    this.overlay.addEventListener("dblclick", (event) => this.onDoubleClick(event));
    this.workspace.addEventListener("dragover", (event) => event.preventDefault());
    this.workspace.addEventListener("drop", (event) => this.onDrop(event));
    window.addEventListener("keydown", (event) => this.onKeyDown(event));
  }

  // Presentation lifecycle

  onLoad(_runtime: Runtime, window: Window): void {
    this.session = null;
    // Only errors that stop the presentation from starting need explaining
    window.addEventListener("error", (event) => {
      if (this.session === null && this.pendingEdit !== null) {
        this.undoAfterDelay(
          this.pendingEdit,
          `That edit caused an error, so it was undone: ${event.message}`,
        );
      } else if (this.session === null) {
        this.showMessage(`The presentation has an error: ${event.message}`);
      }
    });
  }

  onUnload(runtime: Runtime): void {
    this.cancelDrag();
    this.previewChanges = [];
    const canvas = runtime.renderer?.state.canvas;
    if (canvas && this.session !== null) {
      this.updateSnapshot(canvas);
      // Even a slight difference in size would make the slide look like it moves
      const { height, left, top, width } = canvas.getBoundingClientRect();
      Object.assign(this.snapshot.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      });
      this.snapshot.hidden = false;
    }
    this.session = null;
    this.slideList.pause();

    window.clearTimeout(this.snapshotTimeout);
    this.snapshotTimeout = window.setTimeout(() => {
      if (this.pendingEdit !== null) {
        this.undoAfterDelay(
          this.pendingEdit,
          "That edit stopped the presentation from loading, so it was undone.",
        );
        return;
      }
      this.snapshot.hidden = true;
      this.overlay.hidden = true;
      this.showMessage("The presentation hasn’t loaded. There may be an error in its code.");
    }, SNAPSHOT_TIMEOUT);
  }

  onRender(runtime: Runtime): void {
    const { renderer } = runtime;
    if (renderer === null) {
      return;
    }
    if (this.session?.runtime !== runtime) {
      // Wait for the renderer to finish starting
      const { presentation } = renderer.props;
      const hitTester = new HitTester(runtime, renderer.state.canvas!.ownerDocument);
      this.session = { runtime, renderer, presentation, hitTester };
      queueMicrotask(() => this.onPresentationReady());
    } else if (!this.snapshot.hidden) {
      this.updateSnapshot(renderer.state.canvas!);
    }
  }

  private updateSnapshot(canvas: HTMLCanvasElement): void {
    this.snapshot.width = canvas.width;
    this.snapshot.height = canvas.height;
    this.snapshot.getContext("2d")?.drawImage(canvas, 0, 0);
  }

  private onPresentationReady(): void {
    const { session } = this;
    if (session === null) {
      return;
    }

    window.clearTimeout(this.snapshotTimeout);
    this.overlay.hidden = false;

    const { slides } = session.presentation;
    document.title = `${session.presentation.title} – Presenter Editor`;
    if (!this.shouldKeepMessage) {
      this.hideMessage();
    }
    this.shouldKeepMessage = false;
    this.layOut();

    const { pendingEdit } = this;
    const isCorrect = pendingEdit?.isCorrect(session) === true;
    if (isCorrect && pendingEdit.position !== undefined) {
      this.position = pendingEdit.position;
    }
    const slideIndex = Math.min(this.position.slideIndex, slides.length - 1);
    const buildCount = slides[slideIndex]?.animations.length ?? 0;
    this.slideList.update(session.renderer, session.presentation);
    this.showBuild(slideIndex, Math.min(this.position.buildIndex, buildCount));
    this.hideSnapshot(session);

    if (isCorrect && pendingEdit.selection !== undefined) {
      this.selectPath(pendingEdit.selection);
    } else {
      this.restoreSelection(this.selection);
    }
    if (pendingEdit === null) {
      this.isBusy = false;
    } else if (isCorrect) {
      this.finishEdit();
      pendingEdit.onFinish();
    } else {
      this.undoAfterDelay(
        pendingEdit,
        "That edit didn’t have the right effect on the slide, so it was undone.",
      );
    }
    if (this.components.length === 0) {
      void this.loadComponents();
    }
  }

  /** Hides the picture of the slide once the page behind it has had time to appear on the screen. */
  private hideSnapshot(session: Session): void {
    const hide = () => {
      if (this.session === session) {
        this.snapshot.hidden = true;
      }
    };
    const page = session.renderer.state.canvas?.ownerDocument.defaultView;
    page?.requestAnimationFrame(() => page.requestAnimationFrame(hide));
    // Pages that are in the background don't have frames
    window.setTimeout(hide, SNAPSHOT_DELAY);
  }

  /** Undoes an edit that went wrong, unless it's because the presentation hasn't finished loading. */
  private undoAfterDelay(pendingEdit: PendingEdit, message: string): void {
    const { session } = this;
    window.setTimeout(() => {
      if (this.session === session && this.pendingEdit === pendingEdit) {
        this.finishEdit();
        this.showMessage(message, true);
        this.shouldKeepMessage = true;
        void this.changeHistory("undo");
      }
    }, RECHECK_DELAY);
  }

  private selectPath(path: ObjectPath | null): void {
    const object = path && this.session && getObjectAtPath(this.session.presentation, path);
    this.select(object, object ? this.getParents(path!) : []);
  }

  private restoreSelection(previous: Selection | null): void {
    const object =
      previous && this.session ? getObjectAtPath(this.session.presentation, previous.path) : null;
    const isSameObject =
      object !== null &&
      object.objectType === previous?.object.objectType &&
      this.getSiblings(this.getParents(previous.path)).length === previous.siblingCount;
    this.selectPath(isSameObject ? previous!.path : null);
  }

  private getParents({ childIndices, slideIndex }: ObjectPath): SlideObject[] {
    return childIndices.slice(0, -1).flatMap((_, index) => {
      const path = { slideIndex, childIndices: childIndices.slice(0, index + 1) };
      return (this.session && getObjectAtPath(this.session.presentation, path)) ?? [];
    });
  }

  private getSiblings(parents: SlideObject[]): SlideObject[] {
    const parent = parents.at(-1);
    return parent === undefined ? (this.slide?.objects ?? []) : getChildren(parent);
  }

  // Navigation

  private get slide(): Slide | null {
    return this.session?.presentation.slides[this.position.slideIndex] ?? null;
  }

  private step(direction: 1 | -1): void {
    const { session, slide } = this;
    if (session === null || slide === null) {
      return;
    }
    const { buildIndex, slideIndex } = this.position;
    const nextBuildIndex = buildIndex + direction;
    if (nextBuildIndex >= 0 && nextBuildIndex <= slide.animations.length) {
      this.goTo(slideIndex, nextBuildIndex);
      return;
    }
    const nextSlide = session.presentation.slides[slideIndex + direction];
    if (nextSlide !== undefined) {
      this.goTo(slideIndex + direction, direction === 1 ? 0 : nextSlide.animations.length);
    }
  }

  private goTo(slideIndex: number, buildIndex: number): void {
    if (this.finishNudge()) {
      return;
    }
    if (this.session === null || this.isBusy) {
      return;
    }
    this.hideNote();
    const isSameSlide = slideIndex === this.position.slideIndex;
    this.showBuild(slideIndex, buildIndex);
    this.select(
      isSameSlide ? (this.selection?.object ?? null) : null,
      isSameSlide ? (this.selection?.parents ?? []) : [],
    );
  }

  private showBuild(slideIndex: number, buildIndex: number): void {
    this.position = { slideIndex, buildIndex };
    this.session?.renderer.renderSlide(slideIndex, buildIndex);
    this.session?.hitTester.reset();
    this.showHover(null);
    this.slideList.setCurrent(slideIndex);
    this.buildLabel.textContent = `Build ${buildIndex} of ${this.slide?.animations.length ?? 0}`;
  }

  // Selection

  private select(object: SlideObject | null, parents: SlideObject[] = []): void {
    const path =
      object === null || this.slide === null
        ? null
        : getPathToObject(this.slide, this.position.slideIndex, [...parents, object]);
    this.selection =
      object === null || path === null
        ? null
        : { object, parents, path, siblingCount: this.getSiblings(parents).length };
    this.showSelection();
    void this.updatePanel();
  }

  /** Returns what's at a point, preferring objects next to the one that's selected. */
  private pick(point: Point): { object: SlideObject; parents: SlideObject[] } | null {
    const { hitTester } = this.session ?? {};
    if (hitTester === undefined || this.slide === null) {
      return null;
    }
    const parents = this.selection?.parents ?? [];
    for (let depth = parents.length; depth >= 0; depth--) {
      const parent = parents[depth - 1];
      const siblings =
        parent === undefined
          ? this.slide.objects.filter((object) => !this.isBackground(object))
          : getChildren(parent);
      const object = hitTester.pick(siblings, point);
      if (object !== null) {
        return { object, parents: parents.slice(0, depth) };
      }
    }
    return null;
  }

  /**
   * Whether an object comes entirely from a library, like a border that's on every slide. These can
   * only be selected from the list of objects, so that they don't get in the way.
   */
  private isBackground(object: SlideObject): boolean {
    const locations = this.getLocations(object);
    return (
      !this.isEditingTemplate &&
      object !== this.selection?.object &&
      locations.length > 0 &&
      locations.every(({ library }) => library !== null)
    );
  }

  private onDoubleClick(event: MouseEvent): void {
    if (this.selection === null || this.session === null) {
      return;
    }
    const { object, parents } = this.selection;
    const child = this.session.hitTester.pick(getChildren(object), this.getPoint(event));
    if (child !== null) {
      this.select(child, [...parents, object]);
    } else if (object.objectType === "Text") {
      const input = this.panel.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)");
      input?.focus();
      input?.select();
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (isTyping(event.target)) {
      return;
    }
    const isUndo = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z";
    if (isUndo && this.nudgeTimeout !== null) {
      event.preventDefault();
      this.cancelDrag();
    } else if (isUndo) {
      event.preventDefault();
      void this.changeHistory(event.shiftKey ? "redo" : "undo");
    } else if (this.selection !== null && event.key in NUDGE_DIRECTIONS) {
      event.preventDefault();
      const [x, y] = NUDGE_DIRECTIONS[event.key]!;
      const distance = event.shiftKey ? LARGE_NUDGE : NUDGE;
      this.nudge(x * distance, y * distance);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      this.step(event.key === "ArrowRight" ? 1 : -1);
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d") {
      event.preventDefault();
      if (this.finishNudge()) {
        return;
      }
      void (this.selection === null ? this.duplicateSlide() : this.duplicateObject());
    } else if (event.key === "Backspace" || event.key === "Delete") {
      if (this.finishNudge()) {
        return;
      }
      if (this.selection !== null) {
        void this.removeObject();
      } else if (this.slideList.element.contains(document.activeElement)) {
        void this.removeSlide();
      }
    } else if (event.key === "Escape") {
      if (this.drag !== null) {
        this.cancelDrag();
      } else {
        const parents = this.selection?.parents ?? [];
        this.select(parents.at(-1) ?? null, parents.slice(0, -1));
      }
    }
  }

  // Dragging

  private onPointerDown(event: PointerEvent): void {
    if (this.finishNudge()) {
      return;
    }
    if (event.button !== 0 || this.session === null || this.isBusy) {
      return;
    }
    (document.activeElement as HTMLElement | null)?.blur();
    this.hideNote();
    const point = this.getPoint(event);
    const handle = ((event.target as HTMLElement).dataset["handle"] ?? null) as Handle | null;
    const picked = handle === null ? this.pick(point) : this.selection;
    if (picked?.object !== this.selection?.object) {
      this.select(picked?.object ?? null, picked?.parents);
    }

    if (this.startDrag(handle, { x: event.clientX, y: event.clientY })) {
      this.overlay.setPointerCapture(event.pointerId);
    }
  }

  private startDrag(handle: Handle | null, start: Point): boolean {
    const { selection, session } = this;
    const drawing = selection && this.getDrawing(selection.object);
    if (!selection || !drawing || session === null || this.slide === null) {
      return false;
    }
    // How to resize something depends on how the code makes it, which could still be loading
    if (handle !== null && !this.traces.has(selection.object)) {
      return false;
    }
    const { a, b, c, d } = drawing.transform;
    const startBounds = session.hitTester.getBounds(selection.object);
    const getters =
      handle === null
        ? this.getMovement()
        : getResize(this.getCurrentObject(selection.object), handle, {
            width: (startBounds?.width ?? 0) / Math.hypot(a, b),
            height: (startBounds?.height ?? 0) / Math.hypot(c, d),
          });
    this.drag = {
      start,
      startBounds,
      toObject: new DOMMatrix([a, b, c, d, 0, 0]).inverse(),
      handle,
      settings: handle === null ? DRAG_SETTINGS : RESIZE_SETTINGS,
      properties: Object.entries(getters).flatMap(([key, getValue]) => {
        const { props } = getHolder(this.slide!, this.position.buildIndex, selection.object, key);
        const initialValue = props[key];
        return typeof initialValue === "number" ? [{ key, props, initialValue, getValue }] : [];
      }),
      hasMoved: false,
    };
    return true;
  }

  /** Returns an object with any changes that animations have made to it so far. */
  private getCurrentObject(object: SlideObject): SlideObject {
    const entries = Object.keys(object).map((key) => [
      key,
      getHolder(this.slide!, this.position.buildIndex, object, key).props[key],
    ]);
    return Object.fromEntries(entries);
  }

  /** Returns how the selected object's position changes when it's dragged. */
  private getMovement(): Record<string, GetValue> {
    const current = this.getCurrentObject(this.selection!.object) as unknown as Record<
      string,
      unknown
    >;
    return Object.fromEntries(
      POSITION_KEYS.flat().flatMap((key) => {
        const value = current[key];
        const getValue: GetValue = (x, y) =>
          (value as number) + (key.toLowerCase().endsWith("x") ? x : y);
        return typeof value === "number" ? [[key, getValue]] : [];
      }),
    );
  }

  private onPointerMove(event: PointerEvent): void {
    const { drag, session } = this;
    if (session === null || this.isBusy) {
      return;
    }
    if (drag === null) {
      const picked = this.pick(this.getPoint(event));
      const isSelected = picked?.object === this.selection?.object;
      this.showHover(picked === null || isSelected ? null : picked.object);
      return;
    }

    let [x, y] = [event.clientX - drag.start.x, event.clientY - drag.start.y];
    if (!drag.hasMoved && Math.hypot(x, y) <= DRAG_THRESHOLD) {
      return;
    }
    if (event.shiftKey && drag.handle === null) {
      [x, y] = Math.abs(x) > Math.abs(y) ? [x, 0] : [0, y];
    }

    const scale = this.getCanvasScale();
    const objectMovement = drag.toObject.transformPoint({ x: x / scale, y: y / scale });
    this.moveDrag(drag, objectMovement, event.shiftKey);
  }

  /** Shows what a drag would do, without changing any code. */
  private moveDrag(drag: Drag, objectMovement: DOMPoint, isProportional: boolean): void {
    if (!drag.hasMoved) {
      drag.hasMoved = true;
      if (!this.removeLockedProperties(drag)) {
        this.cancelDrag();
        return;
      }
    }
    const isMovable = (axis: string) =>
      drag.handle !== null || drag.properties.some(({ key }) => key.toLowerCase().endsWith(axis));
    objectMovement.x *= isMovable("x") ? 1 : 0;
    objectMovement.y *= isMovable("y") ? 1 : 0;
    const { object } = this.selection!;
    if (drag.handle !== null && "anchor" in object) {
      const anchored = object as SlideObject & { anchor: Anchor };
      for (const axis of ["x", "y"] as const) {
        if (!drag.properties.some(({ key }) => key === axis)) {
          objectMovement[axis] *= getGrowthInPlace(anchored, drag.handle, axis);
        }
      }
    }
    for (const { getValue, key, props } of drag.properties) {
      props[key] = getValue(objectMovement.x, objectMovement.y, isProportional);
    }
    this.redraw();
    this.showHover(null);
    const { session } = this;
    if (drag.handle !== null && session !== null) {
      session.hitTester.reset();
      this.showOutline(this.outline, session.hitTester.getBounds(this.selection!.object));
      return;
    }
    const movement = drag.toObject.inverse().transformPoint(objectMovement);
    this.showOutline(
      this.outline,
      drag.startBounds && {
        ...drag.startBounds,
        x: drag.startBounds.x + movement.x,
        y: drag.startBounds.y + movement.y,
      },
    );
  }

  /** Keeps an object from being dragged in directions that can't be saved. */
  private removeLockedProperties(drag: Drag): boolean {
    const object = this.selection!.object;
    if (drag.properties.length === 0) {
      this.showNote("This object doesn’t have a position, so it can’t be dragged.");
      return false;
    }
    if (!this.traces.has(object)) {
      // How the object gets its position is still loading, so is checked once it's dropped
      return true;
    }
    const sources = drag.properties.map(({ key }) => this.getSource(object, key));
    const isResizing = drag.handle !== null && !["start", "end"].includes(drag.handle);
    const [size] = sources;
    if (isResizing ? size!.choice === null : sources.every(({ choice }) => choice === null)) {
      this.showLock(object, sources);
      return false;
    }
    drag.properties = drag.properties.filter(({ key }, index) => {
      const { choice, text } = sources[index]!;
      if (!isResizing || (key !== "x" && key !== "y")) {
        return choice !== null;
      }
      // If code calculates the position, then it might depend on the size, or be for other objects
      return (
        choice !== null &&
        /^-?[\d._]+$/.test(text ?? "") &&
        choice.copyCount <= size!.choice!.copyCount
      );
    });
    return true;
  }

  /** Moves the selected object a little, saving it once there haven't been more movements for a while. */
  private nudge(x: number, y: number): void {
    if (this.isBusy || this.selection === null) {
      return;
    }
    if (this.nudgeTimeout === null) {
      if (this.drag !== null || !this.startDrag(null, { x: 0, y: 0 })) {
        return;
      }
      this.nudgeMovement = new DOMPoint(0, 0);
    }
    this.nudgeMovement.x += x;
    this.nudgeMovement.y += y;
    window.clearTimeout(this.nudgeTimeout ?? undefined);
    this.nudgeTimeout = null;
    if (this.drag !== null) {
      this.moveDrag(this.drag, DOMPoint.fromPoint(this.nudgeMovement), false);
    }
    // Moving cancels the drag if the object is locked
    if (this.drag !== null) {
      this.nudgeTimeout = window.setTimeout(() => this.finishDrag(), NUDGE_DELAY);
    }
  }

  /**
   * Saves a movement from the arrow keys if there is one, in which case whatever else was about to
   * happen shouldn't, since the object is about to change.
   */
  private finishNudge(): boolean {
    const isNudging = this.nudgeTimeout !== null;
    if (isNudging) {
      this.finishDrag();
    }
    return isNudging;
  }

  private finishDrag(): void {
    const { drag } = this;
    if (drag?.hasMoved !== true) {
      this.drag = null;
      return;
    }

    const values = drag.properties
      .map(({ key, props }) => ({ key, value: props[key] as number }))
      .filter(
        ({ value }, index) =>
          Math.abs(value - drag.properties[index]!.initialValue) > drag.settings.tolerance,
      );
    this.cancelDrag();
    void this.change(
      Object.fromEntries(values.map(({ key, value }) => [key, value])),
      drag.settings,
    );
  }

  /** Puts everything back to how it is in the code. */
  private cancelDrag(): void {
    const { drag } = this;
    this.drag = null;
    window.clearTimeout(this.nudgeTimeout ?? undefined);
    this.nudgeTimeout = null;
    if (drag?.hasMoved) {
      for (const { initialValue, key, props } of drag.properties) {
        props[key] = initialValue;
      }
      this.session?.hitTester.reset();
      this.redraw();
      this.showOutline(this.outline, drag.startBounds);
    }
  }

  private redraw(): void {
    this.session?.renderer.renderSlide(this.position.slideIndex, this.position.buildIndex);
  }

  // Editing

  /** Changes the selected object's properties, affecting as little else as possible. */
  private async change(
    values: Record<string, unknown>,
    settings: EditSettings,
    isAmending = false,
  ): Promise<void> {
    const { selection, session, slide } = this;
    if (
      selection === null ||
      session === null ||
      slide === null ||
      Object.keys(values).length === 0 ||
      this.isBusy
    ) {
      return;
    }

    // Shows the change right away, since working out how to make it takes a moment
    this.isBusy = true;
    this.preview(selection.object, values);
    const cancel = () => {
      this.isBusy = false;
      this.clearPreview();
      void this.updatePanel();
    };

    let targets: Target[];
    let plan: ReturnType<typeof planEdit>;
    let users: string[];
    try {
      await this.loadInfos(selection.object);
      await this.loadTraces(selection.object);
      if (this.session !== session) {
        return;
      }
      // Code needs to be compared with the values that it gives
      this.removePreview();
      targets = Object.entries(values).map(([key, value]): Target => ({
        key,
        value,
        currentValue: getHolder(slide, this.position.buildIndex, selection.object, key).props[key],
        source: this.getSource(selection.object, key),
      }));
      this.applyPreview();
      plan = planEdit(session.runtime, targets, settings);
      users = plan === null || isAmending ? [] : await this.getUsers(plan.edit);
    } catch (error) {
      if (this.session === session) {
        cancel();
        this.showMessage(error instanceof Error ? error.message : String(error), true);
      }
      return;
    }
    if (this.session !== session) {
      return;
    }

    if (isAmending) {
      // Nobody asked for this change, so it shouldn't affect anything else
      const edit = [plan?.edit, plan?.alternative].find((option) => option?.subject === "");
      if (edit) {
        this.isBusy = false;
        await this.applyEdit(selection, edit, api.amendEdit, () => {});
      } else {
        cancel();
      }
      return;
    }
    if (plan === null) {
      cancel();
      this.showLock(
        selection.object,
        targets.map(({ source }) => source),
      );
      return;
    }

    const { alternative, edit } = plan;
    const verb = settings === DRAG_SETTINGS ? "Moved" : "Changed";
    this.isBusy = false;
    await this.applyEdit(selection, edit, api.edit, () => {
      const messages = [
        edit.subject !== "" &&
          `${edit.items.length > 0 ? "Changed" : verb} ${edit.subject}${getUsageText(users)}.`,
        edit.replacedCode !== null && `Replaced “${edit.replacedCode}” with a fixed value.`,
      ].filter((message) => message !== false);
      if (messages.length > 0 || alternative !== null) {
        this.showNote(
          messages.join(" ") || `${verb} only this object.`,
          alternative !== null && this.createAlternativeButton(selection, alternative),
        );
        this.note.title = users.join("\n");
      }
    });
  }

  /** Creates a button that replaces the edit that was just made with a different one. */
  private createAlternativeButton(selection: Selection, alternative: PlannedEdit): HTMLElement {
    return createElement(
      "button",
      {
        onclick: async () => {
          const users = await this.getUsers(alternative);
          await this.applyEdit(selection, alternative, api.replaceEdit, () =>
            this.showNote(`Changed ${alternative.subject}${getUsageText(users)}.`),
          );
        },
      },
      [`Change ${alternative.subject} instead`],
    );
  }

  /** Returns the presentations that are affected by what an edit changes in libraries. */
  private async getUsers({ items }: PlannedEdit): Promise<string[]> {
    const users = await Promise.all(items.map(({ module, name }) => api.getUsers(module, name)));
    return [...new Set(users.flat())].sort();
  }

  /** Shows properties on the slide without changing any code. */
  private preview(object: SlideObject, values: Record<string, unknown>): void {
    this.clearPreview();
    const { slide } = this;
    if (slide === null) {
      return;
    }
    this.previewChanges = Object.entries(values).map(([key, value]) => {
      const { props } = getHolder(slide, this.position.buildIndex, object, key);
      return { key, props, value, initialValue: props[key] };
    });
    this.applyPreview();
    this.refresh();
  }

  private applyPreview(): void {
    for (const { key, props, value } of this.previewChanges) {
      props[key] = value;
    }
  }

  private removePreview(): void {
    for (const { initialValue, key, props } of this.previewChanges) {
      props[key] = initialValue;
    }
  }

  private clearPreview(): void {
    if (this.previewChanges.length > 0) {
      this.removePreview();
      this.previewChanges = [];
      this.refresh();
    }
  }

  /** Redraws the slide and measures its objects again. */
  private refresh(): void {
    this.redraw();
    this.session?.hitTester.reset();
    this.showSelection();
  }

  private applyEdit(
    { path }: Selection,
    { changes, expected }: PlannedEdit,
    send: typeof api.edit,
    onFinish: () => void,
  ): Promise<void> {
    const { buildIndex } = this.position;
    const isCorrect = ({ presentation }: Session) => {
      const slide = presentation.slides[path.slideIndex];
      const object = getObjectAtPath(presentation, path);
      return (
        slide !== undefined &&
        object !== null &&
        Object.entries(expected).every(([key, value]) =>
          areEqual(getHolder(slide, buildIndex, object, key).props[key], value, 0.01),
        )
      );
    };
    return this.send(() => send(changes), { isCorrect, onFinish });
  }

  /** Sends an edit, then waits for the presentation to reload with it. */
  private async send(
    request: () => Promise<HistoryState>,
    edit: Omit<PendingEdit, "timeout">,
  ): Promise<void> {
    if (this.isBusy) {
      return;
    }
    this.isBusy = true;
    this.hideMessage();
    this.hideNote();
    // The presentation could reload before the request finishes
    const pendingEdit: PendingEdit = {
      ...edit,
      timeout: window.setTimeout(() => {
        this.pendingEdit = null;
        this.isBusy = false;
        this.showMessage("The code was changed, but the presentation hasn't reloaded.");
      }, RELOAD_TIMEOUT),
    };
    this.pendingEdit = pendingEdit;
    const history = await this.tryRequest(request());
    if (history?.didChange !== true) {
      this.clearPendingEdit();
      this.isBusy = false;
      this.clearPreview();
      void this.updatePanel();
    } else if (history.note !== undefined) {
      this.showNote(history.note);
    }
  }

  private finishEdit(): void {
    this.clearPendingEdit();
    this.isBusy = false;
  }

  private clearPendingEdit(): void {
    window.clearTimeout(this.pendingEdit?.timeout);
    this.pendingEdit = null;
  }

  private async changeHistory(method: "undo" | "redo"): Promise<void> {
    if (!this.isBusy) {
      this.hideNote();
      await this.tryRequest(api[method]());
    }
  }

  private async tryRequest(request: Promise<HistoryState>): Promise<HistoryState | null> {
    try {
      const history = await request;
      this.undoButton.disabled = !history.canUndo;
      this.redoButton.disabled = !history.canRedo;
      return history;
    } catch (error) {
      this.showMessage(error instanceof Error ? error.message : String(error), true);
      return null;
    }
  }

  // Adding and removing

  private async loadComponents(): Promise<void> {
    try {
      this.components = await api.getComponents();
    } catch (error) {
      console.warn(error);
    }
  }

  private createSlideMenu(close: () => void): Child[] {
    const input = createElement("input", { placeholder: "Title", ariaLabel: "Title" });
    const add = (component: Component | null) => {
      close();
      void this.addSlide(component, input.value.trim());
    };
    const form = createElement(
      "form",
      {
        onsubmit: (event: Event) => {
          event.preventDefault();
          add(null);
        },
      },
      [input, createElement("button", { className: "primary" }, ["Add blank slide"])],
    );
    const components = this.components.filter(({ kind }) => kind === "slide");
    return [form, ...createComponentList(components, add)];
  }

  private createComponentMenu(close: () => void): Child[] {
    const isInToolbar = ({ name }: Component) =>
      TOOLBAR_COMPONENTS.includes(name.split(".").at(-1)!);
    const components = this.components.filter(
      (component) => component.kind === "object" && !isInToolbar(component),
    );
    if (components.length === 0) {
      return [createElement("p", {}, ["This presentation doesn’t use any components."])];
    }
    const list = createElement("div");
    const search = createElement("input", {
      type: "search",
      placeholder: "Search",
      ariaLabel: "Search components",
      oninput: () => update(),
      onkeydown: (event) => {
        if (event.key === "Enter") {
          // The key would otherwise also press whichever button is focused once the menu closes
          event.preventDefault();
          list.querySelector("button")?.click();
        }
      },
    });
    const update = () => {
      const text = search.value.toLowerCase();
      list.replaceChildren(
        ...createComponentList(
          components.filter(({ name }) => name.toLowerCase().includes(text)),
          (component) => {
            close();
            void this.addObject(component);
          },
        ),
      );
    };
    update();
    return [search, list];
  }

  private async addToolbarObject(name: string): Promise<void> {
    if (this.components.length === 0) {
      await this.loadComponents();
    }
    // A library's own version will match the rest of the presentation
    const matches = this.components.filter(
      (component) => component.kind === "object" && component.name.split(".").at(-1) === name,
    );
    const component = matches.find(({ library }) => library !== "presenter") ?? matches[0];
    if (component === undefined) {
      this.showMessage("Objects can’t be added without TypeScript installed.", true);
      return;
    }
    const { height, width } = this.session?.presentation.size ?? { width: 0, height: 0 };
    await this.addObject(component, {
      width: Math.round(width / 5),
      height: Math.round(height / 5),
    });
  }

  private async addObject(component: Component, size = { width: 600, height: 600 }): Promise<void> {
    const placement = this.getPlacement(size);
    await this.insertObject((slide) =>
      api.addObject({ slide, component: component.id, placement }),
    );
  }

  private async addImage(file: File): Promise<void> {
    const { session } = this;
    if (session === null) {
      return;
    }
    try {
      const image = await createImageBitmap(file).catch(() => ({ width: 800, height: 800 }));
      const area = this.getAvailableArea();
      const scale = Math.min(
        1,
        (area.width * 0.6) / image.width,
        (area.height * 0.6) / image.height,
      );
      const placement = this.getPlacement({
        width: Math.round(image.width * scale),
        height: Math.round(image.height * scale),
      });
      const data = await readAsBase64(file);
      await this.insertObject((slide) => api.addImage({ slide, name: file.name, data, placement }));
    } catch (error) {
      this.showMessage(error instanceof Error ? error.message : String(error), true);
    }
  }

  private onDrop(event: DragEvent): void {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (file?.type.startsWith("image/")) {
      void this.addImage(file);
    }
  }

  /** Returns the part of the slide that isn't taken up by something like a sidebar. */
  private getAvailableArea(): Bounds {
    const { runtime, hitTester, presentation, renderer } = this.session!;
    const scale =
      (renderer.state.canvas?.width ?? presentation.size.width) / presentation.size.width;
    const backgrounds = this.slide!.objects.filter(
      (object) => this.isBackground(object) && runtime.drawings.has(object),
    )
      .flatMap((object) => hitTester.getBounds(object) ?? [])
      .map(({ height, width, x, y }) => ({
        x: x / scale,
        y: y / scale,
        width: width / scale,
        height: height / scale,
      }));
    return getAvailableArea(presentation.size, backgrounds);
  }

  /** Returns the middle of the slide, or next to it if there's already something there. */
  private getPlacement({ height, width }: { width: number; height: number }): Placement {
    const area = this.getAvailableArea();
    const [centerX, centerY] = [area.x + area.width / 2, area.y + area.height / 2].map(Math.round);
    const objects = this.slide!.objects as unknown as Record<string, unknown>[];
    // Goes diagonally, starting again further to the right before getting too far away
    for (let index = 0; ; index++) {
      const row = index % MAX_OFFSET_COUNT;
      const x = centerX! + (row + Math.floor(index / MAX_OFFSET_COUNT)) * NEW_OBJECT_OFFSET;
      const y = centerY! + row * NEW_OBJECT_OFFSET;
      if (!objects.some((object) => object["x"] === x && object["y"] === y)) {
        return { x, y, width, height };
      }
    }
  }

  /** Adds an object to the current slide, and then selects it. */
  private async insertObject(send: (slide: SiteId) => Promise<HistoryState>): Promise<void> {
    const { session, slide } = this;
    if (session === null || slide === null || this.isBusy) {
      return;
    }
    const calls = await this.loadSlideCalls(slide);
    const call = calls[0];
    if (this.session !== session || this.slide !== slide) {
      return;
    }
    if (call === undefined) {
      this.showNote("This slide is part of a library, so objects can’t be added to it.");
      return;
    }
    const { slideIndex } = this.position;
    const previousObjects = slide.objects;
    const isCorrect = ({ presentation }: Session) =>
      presentation.slides[slideIndex]!.objects.length > previousObjects.length;

    // New objects go after the rest of the slide's own objects, but before any from a library
    const lastIndex = previousObjects.findLastIndex(
      (_, index) => findItem(session.runtime, previousObjects, index) !== null,
    );
    const copyCount = session.runtime.callCounts.get(call.id) ?? 1;
    await this.send(() => send(call.id), {
      isCorrect,
      selection: { slideIndex, childIndices: [lastIndex + 1] },
      onFinish: () => {
        const object = this.selection?.object;
        if (copyCount > 1) {
          this.showNote(`Added to all ${copyCount} slides that use this code.`);
        } else if (object !== undefined && !this.session?.hitTester.getBounds(object)) {
          this.showNote("This is empty or hidden to begin with. Use its options to fill it in.");
        }
      },
    });
  }

  /** Returns the calls in the presentation's own code that create a slide, innermost first. */
  private async loadSlideCalls(slide: Slide): Promise<SiteInfo[]> {
    const frames = this.session?.runtime.framesByObject.get(slide) ?? [];
    const sites = frames.filter(({ result }) => result === "").map(({ site }) => site);
    const newSites = sites.filter((site) => !this.infos.has(site));
    if (newSites.length > 0) {
      for (const [site, info] of await api.inspect(newSites)) {
        this.infos.set(site, info);
      }
    }
    return sites
      .flatMap((site) => this.infos.get(site) ?? [])
      .filter(({ library }) => library === null);
  }

  private findSelectedItem({ object, parents }: Selection): FoundItem | null {
    const siblings = this.getSiblings(parents);
    return this.session && findItem(this.session.runtime, siblings, siblings.indexOf(object));
  }

  private async removeObject(): Promise<void> {
    const { selection, session } = this;
    if (selection === null || session === null) {
      return;
    }
    const found = this.findSelectedItem(selection);
    if (found === null) {
      this.showNote("This is part of a component or a library, so it can’t be removed here.");
      return;
    }
    const { path, siblingCount } = selection;
    const { count, item, listCount } = found;
    await this.send(() => api.removeItem(item), {
      isCorrect: ({ presentation }) =>
        getSiblingsAtPath(presentation, path).length === siblingCount - count,
      selection: null,
      onFinish: () => {
        if (count * listCount > 1) {
          this.showNote(`Removed ${count * listCount} objects that the same code creates.`);
        }
      },
    });
  }

  private async duplicateObject(): Promise<void> {
    const { selection } = this;
    const found = selection && this.findSelectedItem(selection);
    if (!selection || found === null) {
      this.showNote("This is part of a component or a library, so it can’t be duplicated here.");
      return;
    }
    if (found.count > 1) {
      this.showNote(
        `The same code creates ${found.count} objects, so this can’t be duplicated on its own.`,
      );
      return;
    }
    const { path, siblingCount } = selection;
    const childIndices = [...path.childIndices.slice(0, -1), path.childIndices.at(-1)! + 1];
    await this.send(() => api.duplicateObject(found.item), {
      isCorrect: ({ presentation }) => getSiblingsAtPath(presentation, path).length > siblingCount,
      selection: { ...path, childIndices },
      onFinish: () => void this.offsetSelection(),
    });
  }

  /** Moves a copy of an object away from the original, so that both of them are visible. */
  private async offsetSelection(): Promise<void> {
    const { object } = this.selection ?? {};
    if (object !== undefined) {
      const state = object as unknown as Record<string, unknown>;
      const values = POSITION_KEYS.flat().flatMap((key) => {
        const value = state[key];
        return typeof value === "number" ? [[key, value + NEW_OBJECT_OFFSET]] : [];
      });
      await this.change(Object.fromEntries(values), DRAG_SETTINGS, true);
    }
  }

  /** Moves the selected object in front of or behind the one next to it. */
  private async reorderObject(direction: 1 | -1): Promise<void> {
    const { selection, session } = this;
    const found = selection && this.findSelectedItem(selection);
    if (!selection || !found || session === null) {
      return;
    }
    const { path } = selection;
    const siblings = this.getSiblings(selection.parents);
    const index = path.childIndices.at(-1)!;
    const neighborIndex = direction === 1 ? found.startIndex + found.count : found.startIndex - 1;
    const neighbor = findItem(session.runtime, siblings, neighborIndex);
    if (neighbor?.item.list !== found.item.list) {
      return;
    }
    const childIndices = [...path.childIndices.slice(0, -1), index + direction * neighbor.count];
    await this.send(() => api.moveItem(found.item, neighbor.item.index), {
      isCorrect: ({ presentation }) =>
        getSiblingsAtPath(presentation, path).length === selection.siblingCount,
      selection: { ...path, childIndices },
      onFinish: () => {},
    });
  }

  private findSlideItem(index: number): FoundItem | null {
    const { session } = this;
    const found = session && findItem(session.runtime, session.presentation.slides, index);
    if (found === null) {
      this.showNote("The code for the list of slides is too complicated for the editor to change.");
    }
    return found;
  }

  private async addSlide(component: Component | null, title: string): Promise<void> {
    const { slideIndex } = this.position;
    const found = this.findSlideItem(slideIndex);
    if (found !== null) {
      await this.changeSlides(
        () => api.addSlide({ after: found.item, component: component?.id ?? null, title }),
        1,
        found.startIndex + found.count,
      );
    }
  }

  private async duplicateSlide(): Promise<void> {
    const found = this.findSlideItem(this.position.slideIndex);
    if (found !== null) {
      await this.changeSlides(
        () => api.duplicateSlide(found.item),
        found.count,
        found.startIndex + found.count,
      );
    }
  }

  private async removeSlide(): Promise<void> {
    const found = this.findSlideItem(this.position.slideIndex);
    if (found !== null && this.session?.presentation.slides.length === found.count) {
      this.showNote("A presentation needs at least one slide.");
    } else if (found !== null) {
      const slideIndex = Math.max(found.startIndex - 1, 0);
      await this.changeSlides(() => api.removeItem(found.item), -found.count, slideIndex);
    }
  }

  private async moveSlide(from: number, to: number): Promise<void> {
    const found = this.findSlideItem(from);
    const target = this.findSlideItem(to);
    if (found === null || target === null) {
      return;
    }
    if (found.item.list !== target.item.list || found.item.index === target.item.index) {
      this.showNote("These slides are created separately in the code, so they can’t be reordered.");
      return;
    }
    const slideIndex =
      to > from ? target.startIndex + target.count - found.count : target.startIndex;
    await this.changeSlides(() => api.moveItem(found.item, target.item.index), 0, slideIndex);
  }

  /** Changes which slides there are, and then shows one of them. */
  private async changeSlides(
    send: () => Promise<HistoryState>,
    countChange: number,
    slideIndex: number,
  ): Promise<void> {
    const count = this.session!.presentation.slides.length + countChange;
    await this.send(send, {
      isCorrect: ({ presentation }) => presentation.slides.length === count,
      position: { slideIndex, buildIndex: 0 },
      selection: null,
      onFinish: () => {},
    });
  }

  // Source code

  /** Loads information about the calls that objects and their animations came from. */
  private async loadInfos(...objects: SlideObject[]): Promise<void> {
    const { session, slide } = this;
    if (session === null || slide === null) {
      return;
    }
    const animations = slide.animations
      .flat()
      .filter((animation) => "object" in animation && objects.includes(animation.object));
    const sites = [...objects, ...animations]
      .flatMap((source) => session.runtime.framesByObject.get(source) ?? [])
      .map(({ site }) => site)
      .filter((site) => !this.infos.has(site));
    if (sites.length > 0) {
      for (const [site, info] of await api.inspect([...new Set(sites)])) {
        this.infos.set(site, info);
      }
    }
  }

  /** Loads how an object and its animations get their properties. */
  private async loadTraces(object: SlideObject): Promise<void> {
    const { session, slide } = this;
    if (session === null || slide === null) {
      return;
    }
    const animations = slide.animations
      .flat()
      .flatMap((animation) =>
        "object" in animation && animation.object === object
          ? [{ source: animation, keys: Object.keys(animation.props) }]
          : [],
      );
    const sources = [{ source: object, keys: Object.keys(object) }, ...animations].filter(
      ({ source }) => !this.traces.has(source),
    );
    if (sources.length > 0) {
      const traces = await api.trace(
        sources.map(({ keys, source }) => ({
          frames: session.runtime.framesByObject.get(source) ?? [],
          keys,
        })),
      );
      sources.forEach(({ source }, index) => this.traces.set(source, traces[index]!));
    }
  }

  private getSource(object: SlideObject, key: string): PropertySource {
    const holder = getHolder(this.slide!, this.position.buildIndex, object, key);
    const trace = this.traces.get(holder.source)?.[key];
    return getPropertySource(this.session!.runtime, trace, holder, key, this.isEditingTemplate);
  }

  /** Returns the calls to show as where an object or animation comes from. */
  private getLocations(source: SlideObject | ObjectAnimation): SiteInfo[] {
    const frames = this.session?.runtime.framesByObject.get(source) ?? [];
    return frames.flatMap(({ site }) => this.infos.get(site) ?? []);
  }

  /** Returns the code to show for an object, which is wherever it's specific to this object. */
  private getLocation(object: SlideObject): SiteInfo | undefined {
    const { callCounts } = this.session!.runtime;
    const locations = this.getLocations(object);
    const ownLocations = locations.filter(({ library }) => library === null);
    return (
      ownLocations.find(({ id }) => callCounts.get(id) === 1) ?? ownLocations[0] ?? locations[0]
    );
  }

  // Panel

  /** Replaces what's in the panel, keeping any sections that were open and where it's scrolled to. */
  private showPanel(...children: HTMLElement[]): void {
    const getSections = () => [...this.panel.querySelectorAll("details")];
    const getName = (section: HTMLElement) => section.firstElementChild?.textContent;
    const openNames = getSections()
      .filter(({ open }) => open)
      .map(getName);
    const { scrollTop } = this.panel;
    this.panel.replaceChildren(...children);
    for (const section of getSections()) {
      section.open ||= openNames.includes(getName(section));
    }
    this.panel.scrollTop = scrollTop;
  }

  private async updatePanel(): Promise<void> {
    const request = ++this.panelRequest;
    const { selection, session } = this;
    // Properties only match the code when there isn't a preview
    const isCurrent = () =>
      request === this.panelRequest &&
      this.session === session &&
      this.drag?.hasMoved !== true &&
      this.previewChanges.length === 0;
    if (session === null || this.slide === null || !isCurrent()) {
      return;
    }
    const children = selection === null ? this.slide.objects : getChildren(selection.object);
    await this.loadInfos(
      ...this.slide.objects,
      ...children,
      ...(selection?.parents ?? []),
      ...(selection ? [selection.object] : []),
    );
    const slideCalls = await this.loadSlideCalls(this.slide);
    if (selection !== null) {
      await this.loadTraces(selection.object);
      if (isCurrent() && this.drag === null) {
        this.showSelection();
      }
    }
    const componentCalls = await this.loadComponentCalls(
      selection === null ? slideCalls : this.getComponentLocations(selection.object),
    );
    if (!isCurrent()) {
      return;
    }
    const hasLibrary = [...this.infos.values()].some(({ library }) => library !== null);
    this.templateButton.hidden = !hasLibrary && !this.isEditingTemplate;
    if (selection === null) {
      const found = findItem(
        session.runtime,
        session.presentation.slides,
        this.position.slideIndex,
      );
      this.showPanel(
        createElement("h2", {}, [this.slide.title || "Untitled"]),
        ...slideCalls.slice(0, 1).map((info) => this.createLocationButton(info)),
        this.createActions([
          ["Duplicate", "Duplicate (⌘D)", () => this.duplicateSlide(), found !== null],
          ["Remove", "Remove this slide", () => this.removeSlide(), found !== null],
        ]),
        ...componentCalls
          .toReversed()
          .flatMap((call, index) =>
            this.createOptions(
              call,
              componentCalls.length > 1 || index > 0,
              ({ name, path, text }) =>
                text !== null ||
                (MAIN_SLIDE_OPTIONS.includes(name) &&
                  !call.options.some((other) => other.name === name && other.path !== path)),
            ),
          ),
        createElement("h2", {}, ["Objects"]),
        this.createObjectList(children, []),
      );
      return;
    }

    const { object, parents } = selection;
    const current = this.getCurrentState(object);
    const properties = Object.entries(current)
      .filter(([key, value]) => !HIDDEN_KEYS.has(key) && isSimpleValue(key, value))
      .sort(([a], [b]) => getKeyOrder(a) - getKeyOrder(b));
    const isMinor = ([key]: [string, unknown]) =>
      MINOR_KEYS.test(key) && this.getSource(object, key).text === null;
    const location = this.getLocation(object);
    const found = this.findSelectedItem(selection);
    const siblings = this.getSiblings(parents);
    const canReorder = (index: number) =>
      found !== null && findItem(session.runtime, siblings, index)?.item.list === found.item.list;
    this.showPanel(
      createElement("nav", {}, [
        createElement("button", { onclick: () => this.select(null) }, ["Slide"]),
        ...parents.map((parent, index) =>
          createElement("button", { onclick: () => this.select(parent, parents.slice(0, index)) }, [
            this.getLabel(parent),
          ]),
        ),
      ]),
      createElement("h2", {}, [this.getLabel(object)]),
      ...(location === undefined ? [] : [this.createLocationButton(location)]),
      this.createActions([
        ["Duplicate", "Duplicate (⌘D)", () => this.duplicateObject(), found?.count === 1],
        [
          found !== null && found.count > 1 ? `Remove all ${found.count}` : "Remove",
          "Remove (Delete)",
          () => this.removeObject(),
          found !== null,
        ],
        [
          "Forward",
          "Move in front of the next object",
          () => this.reorderObject(1),
          found !== null && canReorder(found.startIndex + found.count),
        ],
        [
          "Backward",
          "Move behind the previous object",
          () => this.reorderObject(-1),
          found !== null && canReorder(found.startIndex - 1),
        ],
      ]),
      ...componentCalls.flatMap((call) =>
        this.createOptions(
          // Anything that's also a property of the object is listed with the rest of them
          { ...call, options: call.options.filter((option) => !isProperty(object, option)) },
          true,
          ({ isRequired, text }) => isRequired || text !== null,
        ),
      ),
      ...this.createLockInfo(properties.map(([key]) => this.getSource(object, key))),
      this.createPropertyList(
        object,
        properties.filter((property) => !isMinor(property)),
      ),
      ...(properties.some(isMinor)
        ? [
            createElement("details", {}, [
              createElement("summary", {}, ["More properties"]),
              this.createPropertyList(object, properties.filter(isMinor)),
            ]),
          ]
        : []),
      ...(children.length === 0
        ? []
        : [
            createElement("h2", {}, ["Contents"]),
            this.createObjectList(children, [...parents, object]),
          ]),
    );
  }

  private createActions(
    actions: [label: string, title: string, onClick: () => Promise<void>, isEnabled: boolean][],
  ): HTMLElement {
    return createElement(
      "div",
      { className: "actions" },
      actions.map(([label, title, onClick, isEnabled]) =>
        createElement("button", { title, disabled: !isEnabled, onclick: () => void onClick() }, [
          label,
        ]),
      ),
    );
  }

  /** Returns the calls in the presentation's own code that could be for a component. */
  private getComponentLocations(object: SlideObject): SiteInfo[] {
    const frames = this.session?.runtime.framesByObject.get(object) ?? [];
    return frames
      .filter(({ result }) => result !== null)
      .flatMap(({ site }) => this.infos.get(site) ?? [])
      .filter(({ library }) => library === null);
  }

  private async loadComponentCalls(locations: SiteInfo[]): Promise<ComponentCall[]> {
    if (locations.length === 0) {
      return [];
    }
    try {
      return await api.getComponentCalls(locations.map(({ id }) => id));
    } catch (error) {
      // Everything else about the object can still be changed
      console.warn(error);
      return [];
    }
  }

  /** Lists a component's options, with the ones that aren't likely to be needed at the end. */
  private createOptions(
    { name, options, site }: ComponentCall,
    hasHeading: boolean,
    isMain: (option: ComponentOption) => boolean,
  ): HTMLElement[] {
    const createRows = (items: ComponentOption[]) =>
      createElement(
        "dl",
        {},
        items.flatMap((option) => this.createOptionRow(site, option)),
      );
    const editableOptions = options.filter(
      ({ text, type }) => type.kind !== "other" || text !== null,
    );
    if (editableOptions.length === 0) {
      return [];
    }
    const isShort = hasHeading && editableOptions.length <= MAX_SHORT_OPTION_COUNT;
    const mainOptions = editableOptions.filter((option) => isShort || isMain(option));
    const otherOptions = editableOptions.filter((option) => !mainOptions.includes(option));
    return [
      ...(hasHeading ? [createElement("h2", {}, [`${name} options`])] : []),
      createRows(mainOptions),
      ...(otherOptions.length === 0
        ? []
        : [
            createElement("details", { open: mainOptions.length === 0 }, [
              createElement("summary", {}, ["More options"]),
              createRows(otherOptions),
            ]),
          ]),
    ];
  }

  private createOptionRow(site: SiteId, option: ComponentOption): HTMLElement[] {
    const { defaultText, description, name, path, text, type, value } = option;
    const info = this.infos.get(site);
    const input = createOptionInput(option, (newValue) => {
      const { runtime } = this.session!;
      const copyCount = runtime.callCounts.get(site) ?? 1;
      void this.send(() => api.setOption({ site, path, value: newValue }), {
        // Only the component knows what its options do, so this can only check that it still works
        isCorrect: () => true,
        onFinish: () => {
          if (copyCount > 1) {
            this.showNote(`Changed all ${copyCount} copies.`);
          } else if (text !== null && value === null && !/^[\w$.]+$/.test(text)) {
            this.showNote(`Replaced “${text}” with a fixed value.`);
          }
        },
      });
    });
    input?.setAttribute("aria-label", name);
    const hasHint = text !== null && (input === null || value === null || type.kind === "other");
    return [
      createElement("dt", { title: description || name }, [name]),
      createElement("dd", { title: defaultText === null ? "" : `Default: ${defaultText}` }, [
        input,
        hasHint &&
          createElement(
            "button",
            {
              className: "hint",
              title: `${text}\n\nOpen in code editor`,
              onclick: () => info && void api.openInEditor(info),
            },
            [text],
          ),
      ]),
    ];
  }

  /** Says which library an object's locked properties come from, if any are. */
  private createLockInfo(sources: PropertySource[]): HTMLElement[] {
    const locks = sources.flatMap(({ lock }) => lock ?? []);
    const lock = locks.find(({ isEditable }) => isEditable) ?? locks[0];
    return lock === undefined
      ? []
      : [
          createElement("p", { className: "lock" }, [
            `Some properties are set by the template in ${lock.library}.`,
            lock.isEditable && !this.isEditingTemplate && this.createTemplateButton(),
          ]),
        ];
  }

  private createPropertyList(object: SlideObject, properties: [string, unknown][]): HTMLElement {
    const rows = properties.flatMap(([key, value]) => this.createPropertyRow(object, key, value));
    return createElement("dl", {}, rows);
  }

  /** Returns an object's label, named after the component that it came from if there is one. */
  private getLabel(object: SlideObject): string {
    const frames = this.session?.runtime.framesByObject.get(object) ?? [];
    const frame = frames.findLast(({ result, site }) => result !== null && this.infos.has(site));
    const component = frame && this.infos.get(frame.site)?.callee.split(".").at(-1);
    // A component's main object is usually a group, so other parts need their own names
    const part = frame?.result && frame.result !== "group" ? ` ${frame.result}` : "";
    const name = component && component + part;
    return getLabel(this.getCurrentState(object) as unknown as SlideObject, name);
  }

  private createPropertyRow(object: SlideObject, key: string, value: unknown): HTMLElement[] {
    const { session, slide } = this;
    if (session === null || slide === null) {
      return [];
    }
    const holder = getHolder(slide, this.position.buildIndex, object, key);
    const source = this.getSource(object, key);
    const input = createPropertyInput(key, value, (newValue) =>
      this.change({ [key]: newValue }, INPUT_SETTINGS),
    );
    if (input !== null) {
      input.setAttribute("aria-label", key);
      input.toggleAttribute("disabled", source.choice === null);
    }

    const info =
      (source.site === null ? undefined : this.infos.get(source.site)) ??
      (holder.isAnimation ? this.getLocations(holder.source)[0] : undefined);
    const hint = holder.isAnimation
      ? `Animated: ${source.text ?? info?.callee ?? ""}`
      : source.text;
    const isPlain = /^["'\d-]/.test(hint ?? "") && !hint?.includes("(");
    return [
      createElement("dt", {}, [key]),
      createElement("dd", {}, [
        input ?? createElement("span", { className: "complex" }, ["Edit in code"]),
        hint !== null &&
          !isPlain &&
          createElement(
            "button",
            {
              className: "hint",
              title: `${hint}\n\nOpen in code editor`,
              onclick: () => info && void api.openInEditor(info),
            },
            [hint],
          ),
      ]),
    ];
  }

  private createLocationButton(info: SiteInfo): HTMLElement {
    const button = createElement(
      "button",
      {
        className: "location",
        title: "Open in code editor",
        onclick: () => void api.openInEditor(info),
      },
      [`${info.displayPath}:${info.line}`],
    );
    return button;
  }

  private createObjectList(objects: SlideObject[], parents: SlideObject[]): HTMLElement {
    const { drawings } = this.session!.runtime;
    // The frontmost object is drawn last, so list it first
    const items = objects.toReversed().map((object) => {
      const drawing = drawings.get(object);
      const button = createElement(
        "button",
        {
          className: drawing !== undefined && isVisible(drawing) ? "" : "invisible",
          onclick: () => this.select(object, parents),
          onpointerenter: () => this.showHover(object),
          onpointerleave: () => this.showHover(null),
        },
        [this.getLabel(object)],
      );
      return createElement("li", {}, [button]);
    });
    return createElement("ul", {}, items);
  }

  private getCurrentState(object: SlideObject): Record<string, unknown> {
    const state = this.session?.runtime.drawings.get(object)?.args.object ?? object;
    return state as unknown as Record<string, unknown>;
  }

  // Messages

  private setEditingTemplate(isEditingTemplate: boolean): void {
    this.isEditingTemplate = isEditingTemplate;
    this.templateButton.textContent = isEditingTemplate ? "Done editing template" : "Edit template";
    document.body.classList.toggle("editing-template", isEditingTemplate);
    this.hideNote();
    void this.updatePanel();
  }

  /** Explains why an object can't be changed, and offers what can be done about it. */
  private showLock(object: SlideObject, sources: PropertySource[]): void {
    const lock = sources.find((source) => source.lock !== null)?.lock;
    this.showNote(
      lock
        ? `This is part of the template in ${lock.library}${lock.isEditable ? "." : ", which can’t be changed here."}`
        : "The code for this is too complicated for the editor to change.",
      lock?.isEditable === true && this.createTemplateButton(),
      this.createOpenButton(object),
    );
  }

  private createTemplateButton(): HTMLElement {
    return createElement("button", { onclick: () => this.setEditingTemplate(true) }, [
      "Edit template",
    ]);
  }

  private createOpenButton(object: SlideObject): HTMLElement | false {
    const location = this.getLocation(object);
    return (
      location !== undefined &&
      createElement("button", { onclick: () => void api.openInEditor(location) }, ["Open code"])
    );
  }

  private showMessage(text: string, canDismiss = false): void {
    this.message.replaceChildren(
      text,
      ...(canDismiss
        ? [createElement("button", { onclick: () => this.hideMessage() }, ["Dismiss"])]
        : []),
    );
    this.message.hidden = false;
  }

  /** Shows something that doesn't need a response, so goes away by itself. */
  private showNote(text: string, ...actions: Child[]): void {
    this.note.replaceChildren(...createElement("div", {}, [text, ...actions]).childNodes);
    this.note.title = "";
    this.note.hidden = false;
    window.clearTimeout(this.noteTimeout);
    this.noteTimeout = window.setTimeout(() => this.hideNote(), NOTE_DURATION);
  }

  private hideNote(): void {
    this.note.hidden = true;
  }

  private hideMessage(): void {
    this.message.hidden = true;
  }

  // Geometry

  /** Makes the stage as large as it can be while matching the shape of the slides. */
  private layOut(): void {
    const { height, width } = this.session?.presentation.size ?? { width: 16, height: 9 };
    const { clientHeight, clientWidth } = this.workspace;
    const padding = 24;
    const scale = Math.min(
      (clientWidth - 2 * padding) / width,
      (clientHeight - 2 * padding) / height,
    );
    // Stays on whole pixels when it's centered, so that everything on top of the slide lines up
    const round = (size: number, space: number) => space - 2 * Math.round((space - size) / 2);
    this.stage.style.width = `${round(width * scale, clientWidth)}px`;
    this.stage.style.height = `${round(height * scale, clientHeight)}px`;
    this.showSelection();
  }

  /** Returns the size of a canvas pixel on the screen. */
  private getCanvasScale(): number {
    const canvas = this.session?.renderer.state.canvas;
    return canvas ? canvas.getBoundingClientRect().width / canvas.width : 1;
  }

  /** Returns where the pointer is on the canvas. */
  private getPoint({ clientX, clientY }: MouseEvent): Point {
    const stageRect = this.overlay.getBoundingClientRect();
    const canvasRect = this.session?.renderer.state.canvas?.getBoundingClientRect();
    const scale = this.getCanvasScale();
    return {
      x: (clientX - stageRect.left - (canvasRect?.left ?? 0)) / scale,
      y: (clientY - stageRect.top - (canvasRect?.top ?? 0)) / scale,
    };
  }

  private showHover(object: SlideObject | null): void {
    this.showOutline(
      this.hoverOutline,
      object && (this.session?.hitTester.getBounds(object) ?? null),
    );
  }

  private showSelection(): void {
    const { selection, session } = this;
    this.showOutline(
      this.outline,
      selection && (session?.hitTester.getBounds(selection.object) ?? null),
    );
  }

  private showOutline(outline: HTMLElement, bounds: Bounds | null): void {
    outline.hidden = bounds === null;
    const canvasRect = this.session?.renderer.state.canvas?.getBoundingClientRect();
    if (bounds === null || canvasRect === undefined) {
      return;
    }
    const scale = this.getCanvasScale();
    outline.style.left = `${canvasRect.left + bounds.x * scale}px`;
    outline.style.top = `${canvasRect.top + bounds.y * scale}px`;
    outline.style.width = `${bounds.width * scale}px`;
    outline.style.height = `${bounds.height * scale}px`;
    if (outline === this.outline) {
      this.showHandles(bounds);
    }
  }

  private showHandles(bounds: Bounds): void {
    const object = this.selection && this.getCurrentObject(this.selection.object);
    const transform = this.selection && this.getDrawing(this.selection.object)?.transform;
    if (object === null || !transform) {
      return;
    }
    const scale = this.getCanvasScale();
    const size = Math.min(bounds.width, bounds.height) * scale;
    const isLine = "startX" in object;
    this.outline.classList.toggle("line", isLine);
    this.outline.replaceChildren(
      ...getHandles(object)
        // Handles would otherwise cover something small, so that it couldn't be moved
        .filter((handle) => isLine || size >= MINIMUM_SIZE_FOR_HANDLES || handle === "se")
        .map((handle) => {
          const element = createElement("div", { className: `handle ${handle}` });
          element.dataset["handle"] = handle;
          if (handle === "start" || handle === "end") {
            const values = object as unknown as Record<string, number>;
            const point = transform.transformPoint({
              x: values[`${handle}X`]!,
              y: values[`${handle}Y`]!,
            });
            element.style.left = `${(point.x - bounds.x) * scale}px`;
            element.style.top = `${(point.y - bounds.y) * scale}px`;
          }
          return element;
        }),
    );
  }

  private getDrawing(object: SlideObject) {
    return this.session?.runtime.drawings.get(object);
  }
}

function getSiblingsAtPath(
  presentation: Presentation,
  { childIndices, slideIndex }: ObjectPath,
): SlideObject[] {
  const parentIndices = childIndices.slice(0, -1);
  if (parentIndices.length === 0) {
    return presentation.slides[slideIndex]?.objects ?? [];
  }
  const parent = getObjectAtPath(presentation, { slideIndex, childIndices: parentIndices });
  return parent === null ? [] : getChildren(parent);
}

/** Whether a component's option is only there to set one of its object's own properties. */
function isProperty(object: SlideObject, { name, path, type }: ComponentOption): boolean {
  const isContent = object.objectType === "Text" && path.length === 1 && type.kind === "text";
  return name in object || isContent || OBJECT_OPTIONS.has(name);
}

async function readAsBase64(file: File): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("The file couldn’t be read."));
    reader.readAsDataURL(file);
  });
  return url.slice(url.indexOf(",") + 1);
}

function getUsageText(users: string[]): string {
  return users.length === 0
    ? ""
    : `, which ${users.length === 1 ? "1 presentation uses" : `${users.length} presentations use`}`;
}

/** Whether a value can be shown in the panel, as opposed to something like a list of objects. */
function isSimpleValue(key: string, value: unknown): boolean {
  return (
    key === "text" ||
    ["string", "number", "boolean"].includes(typeof value) ||
    (typeof value === "object" && value !== null && "red" in value)
  );
}

const FIRST_KEYS = ["text", "x", "y", "startX", "startY", "endX", "endY", "width", "height"];

function getKeyOrder(key: string): number {
  const index = FIRST_KEYS.indexOf(key);
  return index === -1 ? FIRST_KEYS.length : index;
}

new Editor().start();
