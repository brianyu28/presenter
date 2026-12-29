import type { BrowserCanvasRenderer, SlideObject, Text } from "presenter";

import { ListSite, SiteId, THREE_MODULE_URL } from "../shared/protocol";

/**
 * Runs in the presentation's page before its code does. Records which calls create each object, and
 * how each object is drawn, for the editor to use.
 */

type ObjectRenderer = BrowserCanvasRenderer["props"]["objectRenderers"][string];
export type DrawArgs = Parameters<ObjectRenderer>[0];

/** A call that was in progress when an object was created. */
export interface Frame {
  readonly site: SiteId;
  /**
   * Where the object is in what the call returned: an empty string if it's the object itself, a
   * property name if it's part of a component, or null if it's somewhere else.
   */
  result: string | null;
}

/** How an object was last drawn. */
export interface Drawing {
  readonly args: DrawArgs;
  readonly draw: ObjectRenderer;
  readonly parent: SlideObject | null;
  /** From the coordinates that the object is in to the slide's */
  readonly transform: DOMMatrix;
  /** From the coordinates that it's drawn with, which are also turned and scaled with it */
  readonly drawnTransform: DOMMatrix;
}

export interface HelperCall {
  readonly result: unknown;
  readonly args: number[];
  readonly call: (...args: number[]) => unknown;
}

/** A list of objects, slides, animations, or lists of animations that the code made. */
export interface RecordedList {
  readonly site: ListSite;
  /** The list that this one is written directly inside of */
  readonly parentSite: ListSite | null;
  /** What each of the list's elements added to it, which can be any number of things if it's spread */
  readonly elements: object[][];
}

/** The editor's page, which this page is inside. */
export interface RuntimeHost {
  onLoad(runtime: Runtime, window: Window): void;
  onRender(runtime: Runtime): void;
  onUnload(runtime: Runtime): void;
}

const MAX_RESULT_SIZE = 5000;

export class Runtime {
  renderer: BrowserCanvasRenderer | null = null;

  /** The presentation's own copy of Presenter.js, which might be from before some of its functions */
  library: Partial<typeof import("presenter")> | null = null;

  /** The calls that led to each object and animation, starting with the innermost. */
  readonly framesByObject = new WeakMap<object, Frame[]>();

  readonly callCounts = new Map<SiteId, number>();
  readonly helperCalls = new Map<SiteId, HelperCall>();
  readonly lists: RecordedList[] = [];

  /** Every object in the current slide, in the order they were drawn. */
  drawings = new Map<SlideObject, Drawing>();

  private readonly activeCalls: SiteId[] = [];
  private readonly activeObjects: SlideObject[] = [];
  private isRecording = false;
  /** How many canvases are being drawn, which is more than one if drawing one draws another */
  private renderDepth = 0;

  constructor(private readonly host: RuntimeHost | null) {}

  start(site: SiteId): void {
    this.activeCalls.push(site);
    this.callCounts.set(site, (this.callCounts.get(site) ?? 0) + 1);
  }

  /** Takes what `start` returns so that a call can start, run, and end in a single expression. */
  end<T>(site: SiteId, _started: void, result: T, call?: HelperCall["call"], args?: unknown[]): T {
    if (call !== undefined && args?.every((arg) => typeof arg === "number")) {
      this.helperCalls.set(site, { result, args, call });
    }
    for (const [name, object] of getCreatedObjects(result)) {
      const frames = this.framesByObject.get(object);
      if (frames === undefined) {
        this.framesByObject.set(
          object,
          this.activeCalls.map((id) => ({ site: id, result: id === site ? name : null })).reverse(),
        );
      } else {
        const frame = frames.find((other) => other.site === site && other.result === null);
        if (frame !== undefined) {
          frame.result = name;
        }
      }
    }

    // Calls that threw an error are still active, so stop those too
    const index = this.activeCalls.lastIndexOf(site);
    if (index !== -1) {
      this.activeCalls.length = index;
    }
    return result;
  }

  /**
   * Puts together a list from what each of its elements adds to it. Lists that are made while a
   * slide is drawn aren't kept: they're for objects that only last until the next time it's drawn,
   * which aren't part of the presentation, and there'd be more of them with every frame.
   */
  list(site: ListSite, elements: unknown[][], parentSite: ListSite | null): unknown[] {
    const items = elements.flat();
    if (this.renderDepth === 0 && items.length > 0 && items.every(isListItem)) {
      this.lists.push({ site, parentSite, elements: elements as object[][] });
    }
    return items;
  }

  /** Returns what a text object shows, which is written the same way as on the slide. */
  getTextContent(text: Text): unknown {
    try {
      const content = this.library?.getTextContent?.(text);
      if (content !== undefined) {
        return content;
      }
    } catch {
      // A format can be a function that doesn't work for every number
    }
    return typeof text.value === "number" ? String(text.value) : text.text;
  }

  /**
   * Loads the presentation's own copy of Presenter.js 3D, which lets the editor measure and pick
   * models even before the presentation uses it.
   */
  async loadThree(): Promise<void> {
    await import(/* @vite-ignore */ THREE_MODULE_URL);
  }

  addRenderer(renderer: BrowserCanvasRenderer): BrowserCanvasRenderer {
    this.renderer = renderer;

    const objectRenderers = Object.fromEntries(
      Object.entries(renderer.props.objectRenderers).map(([type, draw]) => [
        type,
        (args: DrawArgs) => this.drawObject(draw, args),
      ]),
    );
    renderer.props = {
      ...renderer.props,
      objectRenderers,
      ...(this.host !== null && EDITOR_PROPS),
    };

    const renderCanvas = renderer.renderCanvas.bind(renderer);
    const render: typeof renderCanvas = (...args) => {
      this.renderDepth++;
      try {
        renderCanvas(...args);
      } finally {
        this.renderDepth--;
      }
    };
    renderer.renderCanvas = (canvas, ...args) => {
      // Other canvases are for previews in the navigator
      if (canvas !== renderer.state.canvas) {
        render(canvas, ...args);
        return;
      }

      this.isRecording = true;
      this.drawings = new Map();
      try {
        render(canvas, ...args);
      } finally {
        this.isRecording = false;
      }
      this.host?.onRender(this);
    };
    return renderer;
  }

  private drawObject(draw: ObjectRenderer, args: DrawArgs): void {
    if (!this.isRecording) {
      draw(args);
      return;
    }

    const object = args.originalObject;
    let { ctx } = args;
    let transform: DOMMatrix = ctx.context.getTransform();
    // Objects that fade together are drawn on a smaller canvas first. Before Presenter.js had
    // `origin`, it was as big as the slide.
    for (; ctx.layerOf !== undefined; ctx = ctx.layerOf.ctx) {
      const { x, y } = (ctx.layerOf as Partial<typeof ctx.layerOf>).origin ?? { x: 0, y: 0 };
      transform = new DOMMatrix().translate(x, y).multiply(transform);
    }
    // The canvas can have more or fewer pixels than the slide
    const scale = args.slideSize.width / ctx.context.canvas.width;
    const drawnTransform = new DOMMatrix().scale(scale).multiply(transform);
    // Before Presenter.js had `place`, objects were turned and scaled as they were drawn
    const { place } = args as Partial<DrawArgs>;
    transform = place
      ? drawnTransform.multiply(new DOMMatrix([...place.transform]).inverse())
      : drawnTransform;
    const parent = this.activeObjects.at(-1) ?? null;
    this.drawings.set(object, { args, draw, parent, transform, drawnTransform });
    this.activeObjects.push(object);
    try {
      draw(args);
    } finally {
      this.activeObjects.pop();
    }
  }
}

/** Returns the slide objects, animations, and slides in what a call returned, and where they are. */
function getCreatedObjects(result: unknown): [string | null, object][] {
  // The presentation itself is only found by where it's created, to change its options
  if (isCreatedObject(result) || isPresentation(result)) {
    return [["", result]];
  }
  if (!isPlain(result)) {
    return [];
  }
  return getFirstEntries(result).flatMap(([key, value]): [string | null, object][] => {
    if (isCreatedObject(value)) {
      return [[Array.isArray(result) ? null : key, value]];
    }
    const values: unknown[] = Array.isArray(value) ? value.slice(0, MAX_RESULT_SIZE).flat(2) : [];
    return values.filter(isCreatedObject).map((object) => [null, object]);
  });
}

/** Returns what `Object.entries` does, up to a limit, without going through a huge result. */
function getFirstEntries(result: object): [string, unknown][] {
  const entries: [string, unknown][] = [];
  // A long list's items come first, so they're all that's needed unless it has holes
  if (Array.isArray(result) && result.length > MAX_RESULT_SIZE) {
    for (let index = 0; index < MAX_RESULT_SIZE && index in result; index++) {
      entries.push([String(index), result[index]]);
    }
    if (entries.length === MAX_RESULT_SIZE) {
      return entries;
    }
    entries.length = 0;
  }
  for (const key in result) {
    if (entries.length >= MAX_RESULT_SIZE) {
      break;
    }
    if (Object.hasOwn(result, key)) {
      entries.push([key, (result as Record<string, unknown>)[key]]);
    }
  }
  return entries;
}

function isPresentation(value: unknown): value is object {
  return isPlain(value) && "slides" in value && "size" in value && "backgroundColor" in value;
}

function isCreatedObject(value: unknown): value is object {
  return (
    isPlain(value) &&
    ("objectType" in value ||
      ("type" in value && "isKey" in value) ||
      ("objects" in value && "animations" in value))
  );
}

function isListItem(value: unknown): value is object {
  return isCreatedObject(value) || isBuild(value);
}

/**
 * Whether a value is a build of animations that happen together, which can be in lists of their
 * own. It can be empty before any are added. Lists with empty lists in them are only traced in a
 * slide's `animations`.
 */
function isBuild(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every((item) => (isCreatedObject(item) && "isKey" in item) || isBuild(item))
  );
}

function isPlain(value: unknown): value is object {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === Array.prototype || prototype === null;
}

/**
 * How presentations are drawn in the editor, which "Present" doesn't use. The editor has its own ways
 * to change slides and select objects and text, so the usual ones would be in the way. Videos stay on
 * the frame that they start at.
 */
const EDITOR_PROPS = {
  controls: false,
  interactive: false,
  links: false,
  playVideos: false,
  textSelection: false,
  // Slides' thumbnails are only drawn once
  loadAllImagesBeforePresenting: true,
};

declare global {
  interface Window {
    __presenterEditor?: Runtime;
    __presenterEditorHost?: RuntimeHost;
  }
}

const host = window.parent === window ? null : (window.parent.__presenterEditorHost ?? null);
const runtime = new Runtime(host);
window.__presenterEditor = runtime;
host?.onLoad(runtime, window);
window.addEventListener("pagehide", () => host?.onUnload(runtime));
