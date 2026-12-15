import type { Anchor, SlideObject } from "presenter";

import { DRAG_SETTINGS, EditSettings, PropertySource, RESIZE_SETTINGS } from "../edits/planEdit";
import type { Editor } from "../editor";
import { getChildren } from "../session/objects";
import { simplifyNumber } from "../values";
import { getGrowthInPlace, getMovement, getResize, GetValue, Handle } from "./handles";
import { Bounds, isVisible, Point } from "./hitTesting";
import { restoreProperty } from "./Preview";
import { Gap, getGaps, getSnapTargets, Guide, snap } from "./snapping";

/** A property that changes during a drag. */
interface DraggedProperty {
  readonly object: SlideObject;
  readonly key: string;
  readonly props: Record<string, unknown>;
  readonly initialValue: number;
  readonly isNew: boolean;
  readonly getValue: GetValue;
}

interface Drag {
  readonly start: Point;
  readonly startBounds: Bounds | null;
  /** From a movement on the canvas to one in the object's coordinates */
  readonly toObject: DOMMatrix;
  readonly handle: Handle | null;
  readonly settings: EditSettings;
  properties: DraggedProperty[];
  /** Where the other selected objects start out, which move along with the main one */
  readonly extraBounds: (Bounds | null)[];
  /** What the objects could line up with, once they start moving */
  snapTargets?: ReturnType<typeof getSnapTargets>;
  /** Where the things that it could be next to are, to show how far it is from them */
  neighbors?: Bounds[];
  hasMoved: boolean;
  /** Takes away what's shown where the objects started, if what's being dragged is a copy */
  removeOriginals: (() => void) | null;
}

/** Where the pointer is, and which keys are held down. */
type PointerState = Pick<
  PointerEvent,
  "altKey" | "clientX" | "clientY" | "ctrlKey" | "metaKey" | "shiftKey"
>;

/**
 * What the pointer does from when it's pressed until it's let go. If the presentation is reloading,
 * that's kept until it can be used.
 */
interface Gesture {
  readonly handle: Handle | null;
  readonly down: PointerState;
  lastMove: PointerState | null;
  hasStarted: boolean;
  end: { readonly type: "finish" | "cancel"; readonly state: PointerState } | null;
}

/** How close something has to be to line up with something else, in pixels on the screen. */
const SNAP_DISTANCE = 6;
/** Smallest movement that counts as a drag, in pixels on the screen. */
const DRAG_THRESHOLD = 3;
/** How long to wait for more arrow keys before saving a movement. */
const NUDGE_DELAY = 350;

/** Selects, moves, resizes, and copies objects with the pointer, and moves them with arrow keys. */
export class Dragging {
  private drag: Drag | null = null;
  private gesture: Gesture | null = null;
  /** How far the arrow keys have moved the selected object, until it's saved */
  private nudgeMovement = new DOMPoint(0, 0);
  private nudgeTimeout: number | null = null;

  constructor(private readonly editor: Editor) {}

  start(): void {
    const { element } = this.editor.overlay;
    element.addEventListener("pointerdown", (event) => this.onPointerDown(event));
    element.addEventListener("pointermove", (event) => this.onPointerMove(event));
    element.addEventListener("pointerup", (event) => this.endGesture(event, "finish"));
    element.addEventListener("pointercancel", (event) => this.endGesture(event, "cancel"));
    element.addEventListener("pointerleave", () => this.editor.overlay.showHover(null));
    element.addEventListener("dblclick", (event) => {
      void this.editor.edits.run(() => this.onDoubleClick(event));
    });
    // Shows that what's under the pointer would be copied
    for (const type of ["keydown", "keyup"] as const) {
      window.addEventListener(type, (event) =>
        element.classList.toggle("copying", (event as KeyboardEvent).altKey),
      );
    }
  }

  get isActive(): boolean {
    return this.drag !== null;
  }

  /** Whether what's on the slide is somewhere that it isn't in the code. */
  get hasMoved(): boolean {
    return this.drag?.hasMoved === true;
  }

  /** Whether arrow keys have moved something that hasn't been saved yet. */
  get isNudging(): boolean {
    return this.nudgeTimeout !== null;
  }

  // Pointer

  private onPointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest(".text-editor") !== null) {
      return;
    }
    // Saves anything that's being typed first
    (document.activeElement as HTMLElement | null)?.blur();
    this.editor.overlay.element.setPointerCapture(event.pointerId);
    const gesture: Gesture = {
      handle: (target.dataset["handle"] ?? null) as Handle | null,
      down: event,
      lastMove: null,
      hasStarted: false,
      end: null,
    };
    this.gesture = gesture;
    void this.editor.edits.run(() => this.startGesture(gesture));
  }

  /** Does what the pointer has done so far, and then whatever it does next as it happens. */
  private startGesture(gesture: Gesture): void {
    gesture.hasStarted = true;
    this.press(gesture);
    if (gesture.lastMove !== null) {
      this.move(gesture.lastMove);
    }
    if (gesture.end !== null) {
      this.release(gesture);
    }
  }

  private onPointerMove(event: PointerEvent): void {
    const { gesture } = this;
    if (gesture !== null) {
      gesture.lastMove = event;
      if (gesture.hasStarted) {
        this.move(event);
      }
    } else if (!this.editor.pointing.isActive && !this.editor.edits.isBusy && !this.isActive) {
      const { overlay, selection, stage } = this.editor;
      const picked = selection.pick(stage.getPoint(event));
      const isSelected = picked?.object === selection.main?.object;
      overlay.showHover(picked === null || isSelected ? null : picked.object);
    }
  }

  private endGesture(state: PointerState, type: "finish" | "cancel"): void {
    const { gesture } = this;
    this.gesture = null;
    if (gesture !== null) {
      gesture.end = { type, state };
      if (gesture.hasStarted) {
        this.release(gesture);
      }
    }
  }

  private press({ down, handle }: Gesture): void {
    const { messages, playback, pointing, selection, stage } = this.editor;
    const point = stage.getPoint(down);
    if (pointing.isActive) {
      pointing.startArea(point);
      return;
    }
    messages.hideNote();
    playback.stop();
    const { main } = selection;
    if (handle === null) {
      const picked = selection.pick(point);
      const path = picked && selection.getPath(picked.object);
      if (down.shiftKey && picked && path && selection.isNextToMain(path)) {
        selection.toggleExtra(picked.object);
        return;
      }
      if (picked === null || !selection.has(picked.object)) {
        selection.select(picked?.object ?? null, picked?.parents);
      }
    } else if (selection.hasExtras) {
      // Handles only resize the object that they're on
      selection.select(main!.object, main!.parents);
    }
    this.startDrag(handle, { x: down.clientX, y: down.clientY });
  }

  private release({ end, lastMove }: Gesture): void {
    if (this.editor.pointing.isActive) {
      this.editor.pointing.finishArea();
    } else if (end?.type !== "finish") {
      this.cancel();
    } else {
      // The keys that are held down could have changed since the pointer last moved
      if (lastMove !== null) {
        this.move(end.state);
      }
      this.finish(end.state.altKey);
    }
  }

  private async onDoubleClick(event: MouseEvent): Promise<void> {
    const { agents, selection, session, stage, textEditor } = this.editor;
    if (selection.main === null || session === null || agents.isRunning) {
      return;
    }
    const { object, parents } = selection.main;
    const child = session.hitTester.pick(getChildren(object), stage.getPoint(event));
    if (child !== null) {
      selection.select(child, [...parents, object]);
    } else if (object.objectType === "Text") {
      return textEditor.open(object);
    }
  }

  // Dragging

  private startDrag(handle: Handle | null, start: Point): boolean {
    const { selection, session, source, stage } = this.editor;
    const { main } = selection;
    const drawing = main && stage.getDrawing(main.object);
    if (!main || !drawing || session === null) {
      return false;
    }
    // How to resize something depends on how the code makes it, which could still be loading
    if (handle !== null && !source.traces.has(main.object)) {
      return false;
    }
    const { a, b, c, d } = drawing.transform;
    const startBounds = session.hitTester.getBounds(main.object);
    const extras = handle === null ? selection.getExtras() : [];
    const getters =
      handle === null
        ? getMovement(source.getCurrentState(main.object))
        : getResize(source.getCurrentObject(main.object), handle, {
            width: (startBounds?.width ?? 0) / Math.hypot(a, b),
            height: (startBounds?.height ?? 0) / Math.hypot(c, d),
          });
    this.drag = {
      start,
      startBounds,
      toObject: new DOMMatrix([a, b, c, d, 0, 0]).inverse(),
      handle,
      settings: handle === null ? DRAG_SETTINGS : RESIZE_SETTINGS,
      properties: [
        ...this.getProperties(main.object, getters),
        ...extras.flatMap(({ object }) =>
          this.getProperties(object, getMovement(source.getCurrentState(object))),
        ),
      ],
      extraBounds: extras.map(({ object }) => session.hitTester.getBounds(object)),
      hasMoved: false,
      removeOriginals: null,
    };
    return true;
  }

  private getProperties(object: SlideObject, getters: Record<string, GetValue>): DraggedProperty[] {
    return Object.entries(getters).flatMap(([key, getValue]) => {
      const { currentValue, holder, isNew } = this.editor.source.getTarget(object, key);
      return typeof currentValue === "number"
        ? [{ object, key, props: holder.props, initialValue: currentValue, isNew, getValue }]
        : [];
    });
  }

  private move(state: PointerState): void {
    const { drag } = this;
    const { guides, pointing, stage } = this.editor;
    if (pointing.isActive) {
      pointing.resizeArea(stage.getPoint(state));
      return;
    }
    if (drag === null) {
      return;
    }
    let x = state.clientX - drag.start.x;
    let y = state.clientY - drag.start.y;
    if (!drag.hasMoved && Math.hypot(x, y) <= DRAG_THRESHOLD) {
      return;
    }
    const isMoving = drag.handle === null;
    if (state.shiftKey && isMoving) {
      [x, y] = Math.abs(x) > Math.abs(y) ? [x, 0] : [0, y];
    }

    const scale = stage.getCanvasScale();
    const movement = { x: x / scale, y: y / scale };
    const isSnapping = isMoving && !state.metaKey && !state.ctrlKey;
    const snapped = isSnapping
      ? this.snap(drag, movement, state.shiftKey)
      : { movement, guides: [], gaps: [] };
    this.moveDrag(
      drag,
      drag.toObject.transformPoint(snapped.movement),
      state.shiftKey,
      isMoving && state.altKey,
    );
    // Moving cancels the drag if the object is locked
    if (this.drag === null) {
      guides.hide();
    } else {
      guides.show(snapped.guides, snapped.gaps);
    }
  }

  /** Changes a movement on the canvas so that what's dragged lines up with what's near it. */
  private snap(
    drag: Drag,
    movement: Point,
    isConstrained: boolean,
  ): { movement: Point; guides: Guide[]; gaps: Gap[] } {
    const boxes = [drag.startBounds, ...drag.extraBounds].filter((box) => box !== null);
    const canvas = this.editor.session?.renderer.state.canvas;
    if (boxes.length === 0 || !canvas) {
      return { movement, guides: [], gaps: [] };
    }
    drag.neighbors ??= this.getNeighborBounds();
    drag.snapTargets ??= getSnapTargets(drag.neighbors, canvas);
    const left = Math.min(...boxes.map((box) => box.x));
    const top = Math.min(...boxes.map((box) => box.y));
    const box = {
      x: left + movement.x,
      y: top + movement.y,
      width: Math.max(...boxes.map(({ width, x }) => x + width)) - left,
      height: Math.max(...boxes.map(({ height, y }) => y + height)) - top,
    };
    const snapped = snap(box, drag.snapTargets, SNAP_DISTANCE / this.editor.stage.getCanvasScale());
    // Holding shift keeps a movement to one axis, so it can't snap along the other one
    const isLocked = (axis: "x" | "y") => isConstrained && movement[axis] === 0;
    const extra = { x: isLocked("x") ? 0 : snapped.x, y: isLocked("y") ? 0 : snapped.y };
    return {
      movement: { x: movement.x + extra.x, y: movement.y + extra.y },
      guides: snapped.guides.filter(({ axis }) => !isLocked(axis)),
      gaps: getGaps({ ...box, x: box.x + extra.x, y: box.y + extra.y }, drag.neighbors),
    };
  }

  /** Returns where the objects are that ones that are being dragged could line up with. */
  private getNeighborBounds(): Bounds[] {
    const { selection, session, stage } = this.editor;
    const canvas = session?.renderer.state.canvas;
    if (!canvas || selection.main === null) {
      return [];
    }
    return selection.getSiblings(selection.main.parents).flatMap((object) => {
      const drawing = selection.has(object) ? undefined : stage.getDrawing(object);
      const box = drawing && isVisible(drawing) ? session!.hitTester.getBounds(object) : null;
      // Something as big as the slide only lines up with its edges, which are there already
      return box === null || (box.width >= canvas.width && box.height >= canvas.height)
        ? []
        : [box];
    });
  }

  /** Shows what a drag would do, without changing any code. */
  private moveDrag(
    drag: Drag,
    movement: DOMPoint,
    isProportional: boolean,
    isCopying = false,
  ): void {
    const { navigation, overlay, selection, session } = this.editor;
    if (!drag.hasMoved) {
      drag.hasMoved = true;
      // Copies have code of their own, which can always be changed
      if (!isCopying && !this.removeLockedProperties(drag)) {
        this.cancel();
        return;
      }
    }
    const { object } = selection.main!;
    for (const axis of ["x", "y"] as const) {
      const hasAxis = drag.properties.some(({ key }) => key.toLowerCase().endsWith(axis));
      if (drag.handle === null) {
        movement[axis] *= hasAxis ? 1 : 0;
      } else if ("anchor" in object && !drag.properties.some(({ key }) => key === axis)) {
        const anchored = object as SlideObject & { anchor: Anchor };
        movement[axis] *= getGrowthInPlace(anchored, drag.handle, axis);
      }
    }
    if (isCopying !== (drag.removeOriginals !== null)) {
      drag.removeOriginals?.();
      drag.removeOriginals = isCopying ? this.showOriginals(drag) : null;
    }
    for (const { getValue, key, props } of drag.properties) {
      props[key] = getValue(movement.x, movement.y, isProportional);
    }
    navigation.redraw();
    overlay.showHover(null);
    if (drag.handle !== null && session !== null) {
      session.hitTester.reset();
      overlay.outlineSelection(session.hitTester.getBounds(object), []);
      return;
    }
    const { x, y } = drag.toObject.inverse().transformPoint(movement);
    const moveBounds = (bounds: Bounds | null) =>
      bounds && { ...bounds, x: bounds.x + x, y: bounds.y + y };
    overlay.outlineSelection(moveBounds(drag.startBounds), drag.extraBounds.map(moveBounds));
  }

  /**
   * Draws the objects where they started, behind the ones that are being dragged, until what this
   * returns is called.
   */
  private showOriginals(drag: Drag): () => void {
    const { selection, source } = this.editor;
    const lists = selection.getAll().flatMap(({ object, parents }) => {
      const list = this.findList(object, parents.at(-1) ?? null);
      const initialValues = drag.properties
        .filter((property) => property.object === object)
        .map(({ initialValue, key }) => [key, initialValue]);
      const original = {
        ...source.getCurrentObject(object),
        ...Object.fromEntries(initialValues),
      } as SlideObject;
      list?.splice(list.indexOf(object), 0, original);
      return list === null ? [] : [{ list, original }];
    });
    return () => lists.forEach(({ list, original }) => list.splice(list.indexOf(original), 1));
  }

  /** Returns the list that an object is in, on the slide or in the object that contains it. */
  private findList(object: SlideObject, parent: SlideObject | null): SlideObject[] | null {
    const lists = parent === null ? [this.editor.slide?.objects] : Object.values(parent);
    const list = lists.find((value) => Array.isArray(value) && value.includes(object));
    return list !== undefined && !Object.isFrozen(list) ? list : null;
  }

  /** Keeps an object from being dragged in directions that can't be saved. */
  private removeLockedProperties(drag: Drag): boolean {
    const { messages, properties, selection, source } = this.editor;
    const { object } = selection.main!;
    if (drag.properties.length === 0) {
      messages.showNote("This object doesn’t have a position, so it can’t be dragged.");
      return false;
    }
    if (drag.properties.some((property) => !source.traces.has(property.object))) {
      // How the object gets its position is still loading, so is checked once it's dropped
      return true;
    }
    const sources = drag.properties.map(({ key, object: owner }) => source.getSource(owner, key));
    const isResizing = drag.handle !== null && !["start", "end"].includes(drag.handle);
    const [size] = sources;
    if (isResizing ? size!.choice === null : sources.every(({ choice }) => choice === null)) {
      properties.showLock(object, sources);
      return false;
    }
    drag.properties = drag.properties.filter((property, index) =>
      isResizing
        ? canResizeWith(property, sources[index]!, size!)
        : sources[index]!.choice !== null,
    );
    return true;
  }

  /** Saves a drag, or makes copies of the objects where they were dragged to instead. */
  private finish(isCopying = false): void {
    const { drag } = this;
    const { edits, objects, properties, selection } = this.editor;
    if (drag?.hasMoved !== true) {
      this.drag = null;
      this.editor.guides.hide();
      return;
    }
    const moved = drag.properties.filter(
      ({ initialValue, key, props }) =>
        Math.abs((props[key] as number) - initialValue) > drag.settings.tolerance,
    );
    const values = selection.getAll().map(({ object }) =>
      Object.fromEntries(
        moved
          .filter((property) => property.object === object)
          // Copies are written with their own values, which are as round as a drag's changes
          .map(({ key, props }) => [
            key,
            typeof props[key] === "number"
              ? simplifyNumber(props[key], Math.min(drag.settings.tolerance, 0.5))
              : props[key],
          ]),
      ),
    );
    this.cancel();
    if (isCopying && drag.handle === null && moved.length > 0) {
      void objects.duplicate(values);
    } else {
      void edits.run(() => properties.changeSelected(values, drag.settings));
    }
  }

  /** Puts everything back to how it is in the code. */
  cancel(): void {
    const { drag } = this;
    const { guides, navigation, overlay, session } = this.editor;
    this.drag = null;
    guides.hide();
    window.clearTimeout(this.nudgeTimeout ?? undefined);
    this.nudgeTimeout = null;
    if (drag?.hasMoved) {
      drag.removeOriginals?.();
      drag.properties.forEach(restoreProperty);
      navigation.redraw();
      session?.hitTester.reset();
      overlay.showSelection();
    }
  }

  // Arrow keys

  /** Moves the selected objects a little, saving it once there haven't been more for a while. */
  nudge(x: number, y: number): void {
    const { edits } = this.editor;
    if (edits.isBusy) {
      void edits.run(() => this.nudgeNow(x, y));
    } else {
      this.nudgeNow(x, y);
    }
  }

  private nudgeNow(x: number, y: number): void {
    const { agents, playback, selection } = this.editor;
    if (selection.main === null || agents.isLocked()) {
      return;
    }
    playback.stop();
    if (!this.isNudging) {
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
      this.nudgeTimeout = window.setTimeout(() => this.finishNudge(), NUDGE_DELAY);
    }
  }

  /** Saves a movement from the arrow keys, if there is one. */
  finishNudge(): void {
    if (this.isNudging) {
      this.finish();
    }
  }
}

/** Whether resizing an object can also change a property, like its position. */
function canResizeWith(
  { isNew, key }: DraggedProperty,
  { choice, text }: PropertySource,
  size: PropertySource,
): boolean {
  if (key !== "x" && key !== "y") {
    return choice !== null;
  }
  // If code calculates the position, then it might depend on the size, or be for other objects
  return (
    choice !== null &&
    (isNew || /^-?[\d._]+$/.test(text ?? "")) &&
    choice.copyCount <= size.choice!.copyCount
  );
}
