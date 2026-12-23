import type { Anchor, SlideObject } from "presenter";

import { DRAG_SETTINGS, EditSettings, PropertySource, RESIZE_SETTINGS } from "../edits/planEdit";
import type { Editor } from "../editor";
import { isNumberCode } from "../edits/valueCode";
import { findAncestry } from "../session/objects";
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
  /** The value that the drag starts from */
  readonly initialValue: number;
  /** The value before the drag, which is null for a size that fits what's in it */
  readonly originalValue: number | null;
  readonly isNew: boolean;
  readonly getValue: GetValue;
  /** The value when it's resized from its center, like while holding Option */
  readonly getCenteredValue: GetValue | null;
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
export type PointerState = Pick<
  PointerEvent,
  "altKey" | "clientX" | "clientY" | "ctrlKey" | "metaKey" | "shiftKey"
>;

/** How close something has to be to line up with something else, in pixels on the screen. */
const SNAP_DISTANCE = 6;
/** Smallest movement that counts as a drag, in pixels on the screen. */
const DRAG_THRESHOLD = 3;

/**
 * Moves, resizes, and copies the selected objects while they're dragged, showing what that would do
 * until it's saved or cancelled.
 */
export class Dragging {
  private drag: Drag | null = null;

  constructor(private readonly editor: Editor) {}

  get isActive(): boolean {
    return this.drag !== null;
  }

  /** Whether what's on the slide is somewhere that it isn't in the code. */
  get hasMoved(): boolean {
    return this.drag?.hasMoved === true;
  }

  /** Starts dragging what's selected, from a handle or from anywhere on it. */
  begin(handle: Handle | null, start: Point): boolean {
    const { build, ghost, selection, session, source, stage } = this.editor;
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
    // Where it starts is dragged instead, if that's what changes to it go to
    const startBounds =
      (build.isChangingStart ? ghost.getStart() : null) ?? session.hitTester.getBounds(main.object);
    const extras = handle === null ? selection.getExtras() : [];
    const size = {
      width: (startBounds?.width ?? 0) / Math.hypot(a, b),
      height: (startBounds?.height ?? 0) / Math.hypot(c, d),
    };
    const object = source.getEditedState(main.object) as unknown as SlideObject;
    const getters =
      handle === null
        ? this.getMovement(main.object, object as unknown as Record<string, unknown>)
        : getResize(object, handle, size);
    const centered = handle === null ? {} : getResize(object, handle, size, true);
    this.drag = {
      start,
      startBounds,
      toObject: new DOMMatrix([a, b, c, d, 0, 0]).inverse(),
      handle,
      // Rounded to whole units on the slide, which are smaller in a group that's scaled up
      settings:
        handle === null
          ? { ...DRAG_SETTINGS, tolerance: DRAG_SETTINGS.tolerance / Math.hypot(a, b) }
          : RESIZE_SETTINGS,
      properties: [
        ...this.getProperties(main.object, getters, centered),
        ...extras.flatMap(({ object }) =>
          this.getProperties(object, this.getMovement(object, source.getCurrentState(object))),
        ),
      ],
      extraBounds: extras.map(({ object }) => session.hitTester.getBounds(object)),
      hasMoved: false,
      removeOriginals: null,
    };
    return true;
  }

  /** Returns what changes when an object moves, other than ends of lines that follow what's moving. */
  private getMovement(
    object: SlideObject,
    state: Record<string, unknown>,
  ): Record<string, GetValue> {
    const others = this.editor.selection.getAll().map((selected) => selected.object);
    const isMoving = (target: unknown) =>
      target != null &&
      findAncestry(
        others.filter((other) => other !== object),
        target as SlideObject,
      ) !== null;
    const isFollowing = { start: isMoving(state["from"]), end: isMoving(state["to"]) };
    return Object.fromEntries(
      Object.entries(getMovement(state)).filter(
        ([key]) => !isFollowing[key.slice(0, -1) as keyof typeof isFollowing],
      ),
    );
  }

  private getProperties(
    object: SlideObject,
    getters: Record<string, GetValue>,
    centered: Record<string, GetValue> = {},
  ): DraggedProperty[] {
    return Object.entries(getters).flatMap(([key, getValue]): DraggedProperty[] => {
      const { currentValue, holder, isNew } = this.editor.source.getTarget(object, key);
      const getCenteredValue = centered[key] ?? null;
      // A size that fits what's in it starts from the size that it is now
      return typeof currentValue === "number" || currentValue === null
        ? [
            {
              object,
              key,
              props: holder.props,
              initialValue: currentValue ?? getValue(0, 0, false),
              originalValue: currentValue,
              isNew,
              getValue,
              getCenteredValue,
            },
          ]
        : [];
    });
  }

  move(state: PointerState): void {
    const { drag } = this;
    const { guides, stage } = this.editor;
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
    this.moveDrag(drag, drag.toObject.transformPoint(snapped.movement), state.shiftKey, {
      isCopying: isMoving && state.altKey,
      isCentered: !isMoving && state.altKey,
    });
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

  /** Shows what moving by an amount in the object's coordinates would do. */
  moveBy(movement: DOMPoint): void {
    if (this.drag !== null) {
      this.moveDrag(this.drag, movement, false, {});
    }
  }

  /** Shows what a drag would do, without changing any code. */
  private moveDrag(
    drag: Drag,
    movement: DOMPoint,
    isProportional: boolean,
    { isCentered = false, isCopying = false }: { isCentered?: boolean; isCopying?: boolean },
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
    for (const { getCenteredValue, getValue, key, props } of drag.properties) {
      const get = (isCentered ? getCenteredValue : null) ?? getValue;
      props[key] = get(movement.x, movement.y, isProportional);
    }
    navigation.redraw();
    overlay.showHover(null);
    if (drag.handle !== null && session !== null) {
      // Resizing changes the object and the groups that it's in
      session.hitTester.forget([object, ...(this.editor.selection.main?.parents ?? [])]);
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
        .map(({ key, originalValue }) => [key, originalValue]);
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
    const { messages, propertyEdits, selection, source } = this.editor;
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
      propertyEdits.showLock(object, sources);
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
  finish(isCopying = false): void {
    const { drag } = this;
    // The originals that are shown while copying would be counted as part of the selection
    drag?.removeOriginals?.();
    if (drag !== null) {
      drag.removeOriginals = null;
    }
    const { edits, objectEdits, propertyEdits, selection } = this.editor;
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
      void objectEdits.duplicate(values);
    } else {
      void edits.run(() => propertyEdits.changeSelected(values, drag.settings));
    }
  }

  /** Puts everything back to how it is in the code. */
  cancel(): void {
    const { drag } = this;
    const { guides, navigation, overlay, session } = this.editor;
    this.drag = null;
    guides.hide();
    if (drag?.hasMoved) {
      drag.removeOriginals?.();
      drag.properties.forEach((property) =>
        restoreProperty({ ...property, initialValue: property.originalValue }),
      );
      navigation.redraw();
      session?.hitTester.reset();
      overlay.showSelection();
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
    (isNew || isNumberCode(text ?? "")) &&
    choice.copyCount <= size.choice!.copyCount
  );
}
