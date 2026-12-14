import "./editor.css";

import type { BrowserCanvasRenderer, Presentation, Slide, SlideObject } from "presenter";

import type { Runtime, RuntimeHost } from "../runtime/runtime";
import { HistoryState, SiteId, SiteInfo } from "../shared/protocol";
import { api } from "./api";
import { createElement, isTyping } from "./dom";
import { Bounds, HitTester, isVisible, Point } from "./hitTesting";
import {
  getChildren,
  getHolder,
  getLabel,
  getObjectAtPath,
  getPathToObject,
  ObjectAnimation,
  ObjectPath,
} from "./objects";
import { EditOption, getPropertySource, planEdit, PropertySource, Target } from "./planEdit";
import { createPropertyInput } from "./propertyInput";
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
  readonly path: ObjectPath;
  readonly buildIndex: number;
  readonly expected: Record<string, unknown>;
  readonly timeout: number;
}

interface Selection {
  readonly path: ObjectPath;
  readonly object: SlideObject;
  /** The objects that contain this one, starting with the outermost */
  readonly parents: SlideObject[];
}

interface Drag {
  readonly start: Point;
  readonly startBounds: Bounds | null;
  /** From a movement on the canvas to one in the object's coordinates */
  readonly toObject: DOMMatrix;
  readonly properties: { key: string; props: Record<string, unknown>; initialValue: number }[];
  hasMoved: boolean;
}

/** Smallest movement that counts as a drag, in pixels on the screen. */
const DRAG_THRESHOLD = 3;
/** How far from where it's dropped that an object can end up, so that code has rounder numbers. */
const DRAG_TOLERANCE = 2;
const INPUT_TOLERANCE = 0.005;
const RELOAD_TIMEOUT = 10_000;
/** Longest time to show a picture of the slide before showing the page as it is, e.g. an error. */
const SNAPSHOT_TIMEOUT = 3000;

const POSITION_KEYS = [
  ["x", "y"],
  ["startX", "startY"],
  ["endX", "endY"],
] as const;
const HIDDEN_KEYS = new Set(["objectType", "description"]);
/** Properties that are rarely used, so are only listed if the code sets them. */
const MINOR_KEYS =
  /^(rotat|skew|scale|preview|drawn|lineSpacing|letterSpacing|length|font(Style|Weight|Variant))/;

class Editor implements RuntimeHost {
  private session: Session | null = null;
  private position = { slideIndex: 0, buildIndex: 0 };
  private selection: Selection | null = null;
  private infos: Map<SiteId, SiteInfo> = new Map();
  private pendingEdit: PendingEdit | null = null;
  private drag: Drag | null = null;
  /** Puts back properties that were changed to show an edit that hasn't been made yet */
  private removePreview: (() => void) | null = null;
  /** Whether an edit is being sent or waiting for the presentation to reload */
  private isBusy = false;
  private panelRequest = 0;
  private snapshotTimeout = 0;

  private readonly slideSelect = createElement("select", {
    onchange: () => this.goTo(this.slideSelect.selectedIndex, 0),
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
  private readonly panel = createElement("aside");

  start(): void {
    window.__presenterEditorHost = this;
    document.body.append(
      createElement("header", {}, [
        this.slideSelect,
        createElement("button", { title: "Previous build (←)", onclick: () => this.step(-1) }, [
          "‹",
        ]),
        this.buildLabel,
        createElement("button", { title: "Next build (→)", onclick: () => this.step(1) }, ["›"]),
        createElement("span", { className: "spacer" }),
        this.undoButton,
        this.redoButton,
      ]),
      createElement("div", { className: "columns" }, [this.workspace, this.panel]),
      this.message,
    );
    this.frame.src = document.body.dataset["presentation"] ?? "/";
    this.showMessage("Loading presentation…");

    new ResizeObserver(() => this.layOut()).observe(this.workspace);
    this.overlay.addEventListener("pointerdown", (event) => this.onPointerDown(event));
    this.overlay.addEventListener("pointermove", (event) => this.onPointerMove(event));
    this.overlay.addEventListener("pointerup", (event) => this.onPointerUp(event));
    this.overlay.addEventListener("pointercancel", () => this.cancelDrag());
    this.overlay.addEventListener("pointerleave", () => this.showHover(null));
    this.overlay.addEventListener("dblclick", (event) => this.onDoubleClick(event));
    window.addEventListener("keydown", (event) => this.onKeyDown(event));
  }

  // Presentation lifecycle

  onLoad(_runtime: Runtime, window: Window): void {
    this.session = null;
    // Only errors that stop the presentation from starting need explaining
    window.addEventListener("error", (event) => {
      if (this.session === null) {
        this.showMessage(`The presentation has an error: ${event.message}`);
      }
    });
  }

  onUnload(runtime: Runtime): void {
    this.cancelDrag();
    this.removePreview = null;
    const canvas = runtime.renderer?.state.canvas;
    if (canvas && this.session !== null) {
      this.snapshot.width = canvas.width;
      this.snapshot.height = canvas.height;
      this.snapshot.getContext("2d")?.drawImage(canvas, 0, 0);
      this.snapshot.hidden = false;
    }
    this.session = null;

    window.clearTimeout(this.snapshotTimeout);
    this.snapshotTimeout = window.setTimeout(() => {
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
    }
  }

  private onPresentationReady(): void {
    const { session } = this;
    if (session === null) {
      return;
    }

    window.clearTimeout(this.snapshotTimeout);
    this.overlay.hidden = false;

    const { slides } = session.presentation;
    this.slideSelect.replaceChildren(
      ...slides.map(({ title }, index) =>
        createElement("option", {}, [`${index + 1}. ${title || "Untitled"}`]),
      ),
    );
    document.title = `${session.presentation.title} – Presenter Editor`;
    this.hideMessage();
    this.layOut();

    const { pendingEdit, selection } = this;
    const slideIndex = Math.min(this.position.slideIndex, slides.length - 1);
    const buildCount = slides[slideIndex]?.animations.length ?? 0;
    this.showBuild(slideIndex, Math.min(this.position.buildIndex, buildCount));
    this.snapshot.hidden = true;
    this.isBusy = false;

    if (pendingEdit !== null) {
      this.finishEdit(session, pendingEdit);
    }
    this.restoreSelection(selection);
  }

  private restoreSelection(previous: Selection | null): void {
    const object =
      previous && this.session ? getObjectAtPath(this.session.presentation, previous.path) : null;
    const isSameObject = object !== null && object.objectType === previous?.object.objectType;
    this.select(isSameObject ? object : null, isSameObject ? this.getParents(previous!.path) : []);
  }

  private getParents({ childIndices, slideIndex }: ObjectPath): SlideObject[] {
    return childIndices.slice(0, -1).flatMap((_, index) => {
      const path = { slideIndex, childIndices: childIndices.slice(0, index + 1) };
      return (this.session && getObjectAtPath(this.session.presentation, path)) ?? [];
    });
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
    if (this.session === null || this.isBusy) {
      return;
    }
    this.cancelChoice();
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
    this.slideSelect.selectedIndex = slideIndex;
    this.buildLabel.textContent = `Build ${buildIndex} of ${this.slide?.animations.length ?? 0}`;
  }

  // Selection

  private select(object: SlideObject | null, parents: SlideObject[] = []): void {
    const path =
      object === null || this.slide === null
        ? null
        : getPathToObject(this.slide, this.position.slideIndex, [...parents, object]);
    this.selection = object === null || path === null ? null : { object, parents, path };
    this.showOutline(
      this.outline,
      this.selection && (this.session?.hitTester.getBounds(this.selection.object) ?? null),
    );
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
      const siblings = parent === undefined ? this.slide.objects : getChildren(parent);
      const object = hitTester.pick(siblings, point);
      if (object !== null) {
        return { object, parents: parents.slice(0, depth) };
      }
    }
    return null;
  }

  private onDoubleClick(event: MouseEvent): void {
    if (this.selection === null || this.session === null) {
      return;
    }
    const { object, parents } = this.selection;
    const child = this.session.hitTester.pick(getChildren(object), this.getPoint(event));
    if (child !== null) {
      this.select(child, [...parents, object]);
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (isTyping(event.target)) {
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      void this.changeHistory(event.shiftKey ? "redo" : "undo");
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      this.step(event.key === "ArrowRight" ? 1 : -1);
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
    if (event.button !== 0 || this.session === null || this.isBusy) {
      return;
    }
    (document.activeElement as HTMLElement | null)?.blur();
    this.cancelChoice();
    const point = this.getPoint(event);
    const picked = this.pick(point);
    if (picked?.object !== this.selection?.object) {
      this.select(picked?.object ?? null, picked?.parents);
    }

    const { selection, session } = this;
    const drawing = selection && session.runtime.drawings.get(selection.object);
    if (!selection || !drawing || this.slide === null) {
      return;
    }
    const { a, b, c, d } = drawing.transform;
    this.overlay.setPointerCapture(event.pointerId);
    this.drag = {
      start: { x: event.clientX, y: event.clientY },
      startBounds: session.hitTester.getBounds(selection.object),
      toObject: new DOMMatrix([a, b, c, d, 0, 0]).inverse(),
      properties: POSITION_KEYS.flat().flatMap((key) => {
        const { props } = getHolder(this.slide!, this.position.buildIndex, selection.object, key);
        const initialValue = props[key];
        return typeof initialValue === "number" ? [{ key, props, initialValue }] : [];
      }),
      hasMoved: false,
    };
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
    drag.hasMoved ||= Math.hypot(x, y) > DRAG_THRESHOLD;
    if (!drag.hasMoved || drag.properties.length === 0) {
      return;
    }
    if (event.shiftKey) {
      [x, y] = Math.abs(x) > Math.abs(y) ? [x, 0] : [0, y];
    }

    // Preview the change without changing any code
    const scale = this.getCanvasScale();
    const movement = { x: x / scale, y: y / scale };
    const objectMovement = drag.toObject.transformPoint(movement);
    for (const { initialValue, key, props } of drag.properties) {
      props[key] =
        initialValue + (key.toLowerCase().endsWith("x") ? objectMovement.x : objectMovement.y);
    }
    this.redraw();
    this.showHover(null);
    this.showOutline(
      this.outline,
      drag.startBounds && {
        ...drag.startBounds,
        x: drag.startBounds.x + movement.x,
        y: drag.startBounds.y + movement.y,
      },
    );
  }

  private onPointerUp(_event: PointerEvent): void {
    const { drag } = this;
    if (drag?.hasMoved !== true) {
      this.drag = null;
      return;
    }
    if (drag.properties.length === 0) {
      this.drag = null;
      this.showMessage("This object doesn't have a position, so it can't be dragged.", true);
      return;
    }

    const values = drag.properties
      .map(({ key, props }) => ({ key, value: props[key] as number }))
      .filter(
        ({ value }, index) =>
          Math.abs(value - drag.properties[index]!.initialValue) > DRAG_TOLERANCE,
      );
    this.cancelDrag();
    void this.change(
      Object.fromEntries(values.map(({ key, value }) => [key, value])),
      DRAG_TOLERANCE,
    );
  }

  /** Puts everything back to how it is in the code. */
  private cancelDrag(): void {
    const { drag } = this;
    this.drag = null;
    if (drag?.hasMoved) {
      for (const { initialValue, key, props } of drag.properties) {
        props[key] = initialValue;
      }
      this.redraw();
      this.showOutline(this.outline, drag.startBounds);
    }
  }

  private redraw(): void {
    this.session?.renderer.renderSlide(this.position.slideIndex, this.position.buildIndex);
  }

  // Editing

  /** Changes the selected object's properties, asking how to if there's more than one way. */
  private async change(values: Record<string, unknown>, tolerance: number): Promise<void> {
    const { selection, session } = this;
    if (selection === null || session === null || Object.keys(values).length === 0) {
      return;
    }

    await this.loadInfos(selection.object);
    await this.updatePanel();
    if (this.session !== session || this.selection !== selection) {
      return;
    }
    const targets = Object.entries(values).map(([key, value]): Target => ({
      key,
      value,
      source: this.getSource(selection.object, key),
    }));
    const { isDirect, options, reason } = planEdit(session.runtime, targets, tolerance);
    const [firstOption] = options;
    if (firstOption === undefined) {
      const isInProject = this.getLocations(selection.object)[0]?.isEditable === true;
      this.showMessage(
        isInProject
          ? "The editor can’t change this, since it depends on other code."
          : "This comes from a shared library, so it can’t be changed here.",
        true,
      );
      return;
    }
    this.preview(selection.object, values);
    if (isDirect) {
      await this.applyEdit(selection, firstOption);
    } else {
      this.showChoice(selection, options, reason);
    }
  }

  /** Shows properties on the slide without changing any code. */
  private preview(object: SlideObject, values: Record<string, unknown>): void {
    this.clearPreview();
    const { slide } = this;
    if (slide === null) {
      return;
    }
    const changes = Object.entries(values).map(([key, value]) => {
      const { props } = getHolder(slide, this.position.buildIndex, object, key);
      const initialValue = props[key];
      props[key] = value;
      return { key, props, initialValue };
    });
    this.removePreview = () => {
      for (const { initialValue, key, props } of changes) {
        props[key] = initialValue;
      }
    };
    this.refresh();
  }

  private clearPreview(): void {
    if (this.removePreview !== null) {
      this.removePreview();
      this.removePreview = null;
      this.refresh();
    }
  }

  /** Redraws the slide and measures its objects again. */
  private refresh(): void {
    this.redraw();
    this.session?.hitTester.reset();
    this.showOutline(
      this.outline,
      this.selection && (this.session?.hitTester.getBounds(this.selection.object) ?? null),
    );
  }

  private async applyEdit(selection: Selection, { changes, expected }: EditOption): Promise<void> {
    if (this.isBusy) {
      return;
    }
    this.isBusy = true;
    this.hideMessage();
    // The presentation could reload before the request finishes
    this.pendingEdit = {
      path: selection.path,
      buildIndex: this.position.buildIndex,
      expected,
      timeout: window.setTimeout(() => {
        this.pendingEdit = null;
        this.isBusy = false;
        this.showMessage("The code was changed, but the presentation hasn't reloaded.");
      }, RELOAD_TIMEOUT),
    };
    const history = await this.tryRequest(api.edit(changes));
    if (history?.didChange !== true) {
      this.clearPendingEdit();
      this.isBusy = false;
      this.clearPreview();
      void this.updatePanel();
    }
  }

  /** Checks that an edit did what it was meant to, and undoes it otherwise. */
  private finishEdit({ presentation }: Session, { buildIndex, expected, path }: PendingEdit): void {
    this.clearPendingEdit();
    const slide = presentation.slides[path.slideIndex];
    const object = getObjectAtPath(presentation, path);
    const isCorrect =
      slide !== undefined &&
      object !== null &&
      Object.entries(expected).every(([key, value]) =>
        areEqual(getHolder(slide, buildIndex, object, key).props[key], value, 0.01),
      );
    if (!isCorrect) {
      this.showMessage(
        "That edit didn't have the right effect on the slide, so it was undone.",
        true,
      );
      void this.changeHistory("undo");
    }
  }

  private clearPendingEdit(): void {
    window.clearTimeout(this.pendingEdit?.timeout);
    this.pendingEdit = null;
  }

  private async changeHistory(method: "undo" | "redo"): Promise<void> {
    if (!this.isBusy) {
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

  private getSource(object: SlideObject, key: string): PropertySource {
    const holder = getHolder(this.slide!, this.position.buildIndex, object, key);
    return getPropertySource(this.session!.runtime, this.infos, holder, key);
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
    const editable = locations.filter(({ isEditable }) => isEditable);
    return editable.find(({ id }) => callCounts.get(id) === 1) ?? editable[0] ?? locations[0];
  }

  // Panel

  private async updatePanel(): Promise<void> {
    const request = ++this.panelRequest;
    const { selection, session } = this;
    // Properties only match the code when there isn't a preview
    const isCurrent = () =>
      request === this.panelRequest &&
      this.session === session &&
      this.drag?.hasMoved !== true &&
      this.removePreview === null;
    if (session === null || this.slide === null || !isCurrent()) {
      return;
    }
    const children = selection === null ? this.slide.objects : getChildren(selection.object);
    await this.loadInfos(
      ...children,
      ...(selection === null ? [] : [...selection.parents, selection.object]),
    );
    if (!isCurrent()) {
      return;
    }
    if (selection === null) {
      this.panel.replaceChildren(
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
    this.panel.replaceChildren(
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
    const canEdit = source.direct !== null || source.shared !== null || source.override !== null;
    const input = createPropertyInput(key, value, (newValue) =>
      this.change({ [key]: newValue }, INPUT_TOLERANCE),
    );
    if (input !== null) {
      input.setAttribute("aria-label", key);
      input.toggleAttribute("disabled", !canEdit);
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

  private showChoice(selection: Selection, options: EditOption[], reason: string): void {
    this.message.replaceChildren(
      createElement("span", {}, [`In the code, ${reason}.`]),
      ...options.map((option) =>
        createElement("button", { onclick: () => void this.applyEdit(selection, option) }, [
          option.label,
        ]),
      ),
      createElement("button", { onclick: () => this.cancelChoice() }, ["Cancel"]),
    );
    this.message.hidden = false;
  }

  private cancelChoice(): void {
    if (this.removePreview !== null) {
      this.clearPreview();
      this.hideMessage();
      void this.updatePanel();
    }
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
    this.stage.style.width = `${width * scale}px`;
    this.stage.style.height = `${height * scale}px`;
    const { selection, session } = this;
    this.showOutline(
      this.outline,
      selection && (session?.hitTester.getBounds(selection.object) ?? null),
    );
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
  }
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
