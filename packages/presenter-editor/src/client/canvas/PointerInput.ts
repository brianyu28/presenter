import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { getChildren } from "../session/objects";
import { findCameraScene, startCameraDrag } from "../three/cameraDragging";
import { selectThreePart } from "../three/picking";
import type { PointerState } from "./Dragging";
import type { Handle } from "./handles";
import { Bounds, Point } from "./hitTesting";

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
  /** What a Shift-click takes out of the selection, unless the pointer moves first */
  toggleOnClick: SlideObject | null;
  /** Where a box to select objects started, when the pointer was pressed on nothing */
  boxStart: Point | null;
}

/**
 * Turns what the pointer does on the slide into selecting, dragging, and editing objects, and
 * shows what's under it.
 */
export class PointerInput {
  /** The box that's dragged out to select everything it touches */
  readonly selectionBox = createElement("div", { className: "selection-box", hidden: true });
  private gesture: Gesture | null = null;
  private hoverFrame: number | null = null;
  private hoverEvent: PointerEvent | null = null;

  constructor(private readonly editor: Editor) {}

  start(): void {
    const { element } = this.editor.overlay;
    element.addEventListener("pointerdown", (event) => this.onPointerDown(event));
    element.addEventListener("pointermove", (event) => this.onPointerMove(event));
    element.addEventListener("pointerup", (event) => this.endGesture(event, "finish"));
    element.addEventListener("pointercancel", (event) => this.endGesture(event, "cancel"));
    element.addEventListener("pointerleave", () => this.editor.overlay.showHover(null));
    element.addEventListener("dblclick", (event) => {
      // Double-clicking text that's being edited selects a word, as it does anywhere else
      if (!this.isEditingInPlace(event.target as Element)) {
        void this.editor.edits.run(() => this.onDoubleClick(event));
      }
    });
    // Shows that what's under the pointer would be copied. Option can be let go of in another app,
    // like after Option-Space opens a launcher, so the pointer checks it again and leaving forgets it.
    for (const type of ["keydown", "keyup", "pointermove", "pointerdown"] as const) {
      window.addEventListener(type, (event) =>
        element.classList.toggle("copying", (event as KeyboardEvent | PointerEvent).altKey),
      );
    }
    window.addEventListener("blur", () => element.classList.remove("copying"));
  }

  /** Whether an element is part of text or an equation that's being changed where it is. */
  private isEditingInPlace(element: Element): boolean {
    const { equationEditor, textEditor } = this.editor;
    return textEditor.contains(element) || equationEditor.contains(element);
  }

  private onPointerDown(event: PointerEvent): void {
    const { editor } = this;
    const target = event.target as HTMLElement;
    if (event.button !== 0 || this.isEditingInPlace(target)) {
      return;
    }
    // In a video, the slide stays as it is at the playhead, so objects are chosen as they look there
    if (editor.audio.isVideo) {
      editor.playback.pause();
    }
    // Saves anything that's being typed first
    (document.activeElement as HTMLElement | null)?.blur();
    const handle = (target.dataset["handle"] ?? null) as Handle | null;
    // Dragging where nothing is in a selected 3D scene moves its camera
    if (
      handle === null &&
      !editor.pointing.isActive &&
      !this.isOnStart(editor.stage.getPoint(event)) &&
      startCameraDrag(editor, event)
    ) {
      return;
    }
    editor.overlay.element.setPointerCapture(event.pointerId);
    const gesture: Gesture = {
      handle,
      down: event,
      lastMove: null,
      hasStarted: false,
      end: null,
      toggleOnClick: null,
      boxStart: null,
    };
    this.gesture = gesture;
    void editor.edits.run(() => this.startGesture(gesture));
  }

  /** Does what the pointer has done so far, and then whatever it does next as it happens. */
  private startGesture(gesture: Gesture): void {
    gesture.hasStarted = true;
    this.press(gesture);
    if (gesture.lastMove !== null) {
      this.move(gesture, gesture.lastMove);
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
        this.move(gesture, event);
      }
      return;
    }
    // Finding what's under the pointer draws it, so it's only done once for each frame
    this.hoverEvent = event;
    this.hoverFrame ??= requestAnimationFrame(() => {
      this.hoverFrame = null;
      this.showHover(this.hoverEvent!);
    });
  }

  private showHover(event: PointerEvent): void {
    const { dragging, edits, overlay, pointing, selection, stage } = this.editor;
    if (this.gesture !== null || pointing.isActive || edits.isBusy || dragging.isActive) {
      return;
    }
    const point = stage.getPoint(event);
    const picked = selection.pick(point);
    const isSelected = picked?.object === selection.main?.object;
    overlay.showHover(picked === null || isSelected ? null : picked.object);
    overlay.element.classList.toggle("three-camera", findCameraScene(this.editor, point) !== null);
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

  private press(gesture: Gesture): void {
    const { down, handle } = gesture;
    const { dragging, messages, playback, pointing, selection, stage } = this.editor;
    const point = stage.getPoint(down);
    if (pointing.isActive) {
      pointing.startArea(point);
      return;
    }
    messages.hideNote();
    playback.stop();
    const { main } = selection;
    if (handle !== null) {
      // Handles only resize the object that they're on
      if (selection.hasExtras) {
        selection.select(main!.object, main!.parents);
      }
    } else if (this.isOnStart(point)) {
      // Where the selected object starts is dragged, if that's what changes to it go to
    } else {
      const picked = selection.pick(point);
      const path = picked && selection.getPath(picked.object);
      if (picked === null) {
        gesture.boxStart = point;
        return;
      }
      if (down.shiftKey && path !== null && selection.isNextToMain(path)) {
        // Shift adds to what's selected straight away, but only takes away on a click, so that
        // Shift can also be held to drag in a straight line
        if (selection.has(picked.object)) {
          gesture.toggleOnClick = picked.object;
        } else {
          selection.toggleExtra(picked.object);
        }
      } else if (!selection.has(picked.object)) {
        selection.select(picked.object, picked.parents);
      }
    }
    dragging.begin(handle, { x: down.clientX, y: down.clientY });
  }

  /** Whether a point is where the selected object starts, while that's what changes go to. */
  private isOnStart({ x, y }: { x: number; y: number }): boolean {
    const start = this.editor.build.isChangingStart ? this.editor.ghost.getStart() : null;
    return (
      start !== null &&
      x >= start.x &&
      x <= start.x + start.width &&
      y >= start.y &&
      y <= start.y + start.height
    );
  }

  private move(gesture: Gesture, state: PointerState): void {
    const { dragging, pointing, stage } = this.editor;
    if (pointing.isActive) {
      pointing.resizeArea(stage.getPoint(state));
    } else if (gesture.boxStart !== null) {
      this.showSelectionBox(getBox(gesture.boxStart, stage.getPoint(state)));
    } else {
      dragging.move(state);
    }
  }

  private release(gesture: Gesture): void {
    const { end, lastMove } = gesture;
    const { dragging, pointing, selection, stage } = this.editor;
    if (pointing.isActive) {
      pointing.finishArea();
    } else if (gesture.boxStart !== null) {
      this.showSelectionBox(null);
      const box =
        end?.type === "finish" ? getBox(gesture.boxStart, stage.getPoint(end.state)) : null;
      if (box !== null && box.width + box.height > 0) {
        this.selectInBox(box, end!.state.shiftKey);
      } else if (end?.type === "finish" && !end.state.shiftKey) {
        selection.select(null);
      }
    } else if (end?.type !== "finish") {
      dragging.cancel();
    } else {
      // The keys that are held down could have changed since the pointer last moved
      if (lastMove !== null) {
        dragging.move(end.state);
      }
      const hasMoved = dragging.hasMoved;
      dragging.finish(end.state.altKey);
      if (!hasMoved && gesture.toggleOnClick !== null) {
        selection.toggleExtra(gesture.toggleOnClick);
      }
    }
  }

  private showSelectionBox(box: Bounds | null): void {
    this.editor.overlay.place(this.selectionBox, box);
  }

  /** Selects the objects on the slide that a box touches, adding to what's selected with Shift. */
  private selectInBox(box: Bounds, isAdding: boolean): void {
    const { selection, session } = this.editor;
    if (session === null) {
      return;
    }
    const isTouching = (bounds: Bounds | null) =>
      bounds !== null &&
      bounds.x < box.x + box.width &&
      bounds.x + bounds.width > box.x &&
      bounds.y < box.y + box.height &&
      bounds.y + bounds.height > box.y;
    const parents = isAdding ? (selection.main?.parents ?? []) : [];
    const objects = selection.getSiblings(parents).filter(
      (object) =>
        // Without Shift, the box replaces what's selected, including what's already in it
        !(isAdding && selection.has(object)) &&
        !selection.isBackground(object) &&
        isTouching(session.hitTester.getBounds(object)),
    );
    const paths = objects.flatMap((object) => selection.getPath(object) ?? []);
    const current = isAdding ? selection.getAll().map(({ path }) => path) : [];
    if (paths.length > 0 || !isAdding) {
      selection.selectPaths([...current, ...paths]);
    }
  }

  private async onDoubleClick(event: MouseEvent): Promise<void> {
    const { agents, equationEditor, selection, session, stage, textEditor } = this.editor;
    if (selection.main === null || session === null || agents.isRunning) {
      return;
    }
    // Objects in 3D scenes aren't drawn on their own, so they're found in the scene instead
    if (selectThreePart(this.editor, stage.getPoint(event))) {
      return;
    }
    const { object, parents } = selection.main;
    const child = session.hitTester.pick(getChildren(object), stage.getPoint(event));
    if (child !== null) {
      selection.select(child, [...parents, object]);
    } else if (object.objectType === "Text") {
      return textEditor.open(object);
    } else if (object.objectType === "Equation") {
      return equationEditor.open(object);
    }
  }
}

/** Returns the box between two points. */
function getBox(start: Point, end: Point): Bounds {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}
