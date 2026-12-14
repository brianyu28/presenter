import "./editor.css";

import type { Anchor, BrowserCanvasRenderer, Presentation, Slide, SlideObject } from "presenter";

import type { Runtime, RuntimeHost } from "../runtime/runtime";
import {
  AgentEvent,
  AgentInfo,
  AgentRequest,
  AnimationPlace,
  BuildItem,
  Change,
  Component,
  ComponentCall,
  ComponentOption,
  HistoryState,
  ListItem,
  NewAnimation,
  ObjectReference,
  Placement,
  PropertyTrace,
  SiteId,
  SiteInfo,
} from "../shared/protocol";
import {
  AgentSettings,
  combineAgentSettings,
  combineSettings,
  SettingsChanges,
  SettingsFiles,
  SettingsScope,
} from "../shared/settings";
import {
  Animation,
  EASING_CHOICES,
  getAnimationName,
  getDuration,
  getEasingMember,
  getParts,
  getSchedule,
} from "./animations";
import { api } from "./api";
import { Composer } from "./Composer";
import { Conversation, Conversations, Turn } from "./Conversations";
import { Child, createElement, isTyping } from "./dom";
import { Bounds, HitTester, isVisible, Point } from "./hitTesting";
import { getGrowthInPlace, getHandles, getResize, GetValue, Handle } from "./handles";
import { findItem, FoundItem } from "./lists";
import { createComponentList, createMenuButton } from "./menu";
import {
  findAncestry,
  getChildren,
  getHolder,
  getLabel,
  getObjectAtPath,
  getPathToObject,
  Holder,
  ObjectAnimation,
  ObjectPath,
} from "./objects";
import { createOptionInput } from "./optionInput";
import {
  EditSettings,
  getNewPropertySource,
  getPropertySource,
  getRemoval,
  planEdit,
  PlannedEdit,
  PropertySource,
  Target,
} from "./planEdit";
import { createPropertyInput } from "./propertyInput";
import { getAvailableArea } from "./placement";
import { SettingsDialog } from "./SettingsDialog";
import { SlideList } from "./SlideList";
import { Timeline, TimelineBuild, TimelinePart, Timing } from "./Timeline";
import { areEqual, getValueCode, simplifyNumber } from "./values";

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
  /** Which part of the build to select, starting from zero */
  readonly partIndex?: number | null;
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
  readonly isNew: boolean;
}

/** Where a change to a property goes. */
interface PropertyTarget {
  readonly holder: Holder;
  readonly currentValue: unknown;
  /** Whether it's an animation that doesn't change the property yet */
  readonly isNew: boolean;
}

/** One of a slide's builds, and the code for it. */
interface FoundBuild extends BuildItem {
  readonly found: FoundItem;
}

/** Animations in a build that the same piece of code creates, which is usually only one. */
interface PartGroup {
  readonly startIndex: number;
  readonly count: number;
}

/** A kind of animation to choose from. */
interface AnimationChoice {
  readonly name: string;
  readonly title: string;
  /** A property that has to start at zero for the animation to do anything */
  readonly startKey: string | null;
  readonly create: (object: ObjectReference) => NewAnimation;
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
    isNew: boolean;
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
/** Presenter.js's functions that create animations. */
const ANIMATION_FUNCTIONS = new Set([
  "Animate",
  "Update",
  "FadeIn",
  "FadeOut",
  "Show",
  "Hide",
  "Pause",
]);
/** Properties that hide an object when they're zero, for an animation to then show it. */
const START_KEYS = ["opacity", "drawn", "length"];
const DEFAULT_PAUSE = 500;
const ARRAY_METHOD = /\.(concat|filter|flat|flatMap|map|slice)$/;
/** What functions that take an animation's options accept, but that aren't about how it looks. */
const MINOR_ANIMATION_KEYS = new Set(["isKey", "notes", "shortcut", "type"]);
/** Properties that are rarely used, so are only listed if the code sets them. */
const MINOR_KEYS =
  /^(rotat|skew|scale|preview|drawn|lineSpacing|letterSpacing|length|font(Style|Weight|Variant))/;

type AgentResult = Extract<AgentEvent, { type: "finish" }>;

/** How long a reload can take to start after a file changes, in milliseconds */
const RELOAD_DELAY = 500;
const AGENT_IMAGE_WIDTH = 1280;
const MAX_TITLE_LENGTH = 80;

type PanelTab = "properties" | "conversations";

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
  /** The part of the current build that's selected, which changes can go to */
  private activePartIndex: number | null = null;
  /** Whether changes go to the slide itself, even if there's an animation that they could go to */
  private isChangingOriginal = false;
  private playFrame: number | null = null;
  /** Whether an agent is changing the code, when nothing else should */
  private isAgentRunning = false;
  private agents: AgentInfo[] = [];
  /** The last thing that an agent changed, as long as nothing else has changed since */
  private undoableTurn: Turn | null = null;
  private settingsFiles: SettingsFiles = {
    global: { path: "", settings: {} },
    project: { path: "", settings: {} },
  };
  private panelTab: PanelTab = "properties";
  /** Why the presentation didn't load, if that's known */
  private loadError: string | null = null;

  private readonly slideList = new SlideList({
    onSelect: (index) => this.goTo(index, 0),
    onMove: (from, to) => void this.moveSlide(from, to),
  });
  private readonly timeline = new Timeline({
    addBuildButton: createMenuButton("+ Build", "Add a build after this one", (close) =>
      this.createAnimationMenu(true, close),
    ),
    addPartButton: createMenuButton(
      "+ Add to this build",
      "Add something that happens in the same build",
      (close) => this.createAnimationMenu(false, close),
    ),
    onSelectBuild: (index) =>
      this.goToBuild(index, index !== this.position.buildIndex && this.settings.playBuilds),
    onSelectPart: (index) => this.selectPart(this.partGroups[index]!.startIndex),
    onMoveBuild: (from, to) => void this.moveBuild(from, to),
    onMovePart: (from, to) =>
      void this.movePart(this.partGroups[from]!.startIndex, this.partGroups[to]!.startIndex),
    onMovePartToBuild: (index, buildIndex) =>
      void this.movePartToBuild(this.partGroups[index]!.startIndex, buildIndex),
    onChangeTiming: (index, timing) =>
      void this.changeTiming(this.partGroups[index]!.startIndex, timing),
    onPlay: () => this.play(),
    onChangeLayout: ({ height, isVisible }) =>
      void this.saveSettings({
        ...(height !== undefined && { timelineHeight: height }),
        ...(isVisible !== undefined && { showTimeline: isVisible }),
      }),
    onSeek: (time) => this.seek(time),
  });
  private readonly composer = new Composer({
    onSend: (prompt) => void this.sendPrompt(prompt),
    onStop: () => void api.stopAgent(),
    onChangeSettings: (changes) => void this.saveAgentSettings(changes),
  });
  /** Where to write a message that starts a conversation */
  private readonly composerSlot = createElement("div", { className: "composer-slot" });
  private readonly conversations = new Conversations({ onOpen: () => this.updateComposer() });
  private readonly settingsDialog = new SettingsDialog({
    getFiles: () => this.settingsFiles,
    getAgents: () => this.agents,
    onChange: (scope, changes) => this.changeSettings(scope, changes),
  });
  private readonly tabButtons: Record<PanelTab, HTMLButtonElement> = {
    properties: createElement("button", { onclick: () => this.showTab("properties") }, [
      "Properties",
    ]),
    conversations: createElement("button", { onclick: () => this.showTab("conversations") }, [
      "Conversations",
    ]),
  };
  private readonly tabs = createElement("div", { className: "tabs", hidden: true }, [
    this.tabButtons.properties,
    this.tabButtons.conversations,
  ]);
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
  private readonly panel = createElement("div", { className: "properties" });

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
        createElement("span", { className: "spacer" }),
        this.templateButton,
        this.undoButton,
        this.redoButton,
        createElement("button", { onclick: () => void this.openSettings() }, ["Settings"]),
      ]),
      createElement("div", { className: "columns" }, [
        this.slideList.element,
        createElement("div", { className: "center" }, [
          this.workspace,
          this.composerSlot,
          this.timeline.element,
        ]),
        createElement("aside", {}, [this.tabs, this.panel, this.conversations.element]),
      ]),
      this.message,
      this.note,
      this.imageInput,
      this.settingsDialog.element,
    );
    this.showTab("properties");
    this.showSettings();
    this.frame.src = document.body.dataset["presentation"] ?? "/";
    this.showMessage("Loading presentation…");
    void this.loadSettings().then(() => this.loadAgents());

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
    this.loadError = null;
    // Only errors that stop the presentation from starting need explaining
    window.addEventListener("error", (event) => {
      if (this.session === null) {
        this.loadError = event.message;
      }
      if (this.isAgentRunning) {
        // It could be partway through changing something
        return;
      }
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
    this.cancelPlayback();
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
      if (this.isAgentRunning) {
        return;
      }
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

    if (isCorrect && pendingEdit.partIndex !== undefined) {
      this.activePartIndex = pendingEdit.partIndex;
    }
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
    // These can be selected at the same time as any object
    const { activeAnimation, activePartIndex } = this;
    const shouldKeepPart =
      activeAnimation?.type === "Pause" ||
      (activePartIndex !== null && this.getPartGroup(activePartIndex).count > 1);
    this.select(
      object,
      object ? this.getParents(path!) : [],
      shouldKeepPart ? activePartIndex : undefined,
    );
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
      this.goToBuild(nextBuildIndex, direction === 1 && this.settings.playBuilds);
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
    this.activePartIndex = null;
    this.isChangingOriginal = false;
    this.showBuild(slideIndex, buildIndex);
    this.select(
      isSameSlide ? (this.selection?.object ?? null) : null,
      isSameSlide ? (this.selection?.parents ?? []) : [],
    );
  }

  private goToBuild(buildIndex: number, shouldPlay: boolean): void {
    this.goTo(this.position.slideIndex, buildIndex);
    if (shouldPlay && this.position.buildIndex === buildIndex) {
      this.play();
    }
  }

  private showBuild(slideIndex: number, buildIndex: number): void {
    this.cancelPlayback();
    this.position = { slideIndex, buildIndex };
    this.session?.renderer.renderSlide(slideIndex, buildIndex);
    this.session?.hitTester.reset();
    this.showHover(null);
    this.slideList.setCurrent(slideIndex);
  }

  // Selection

  private select(
    object: SlideObject | null,
    parents: SlideObject[] = [],
    partIndex = this.getPartIndex(object),
  ): void {
    this.activePartIndex = partIndex;
    const path =
      object === null || this.slide === null
        ? null
        : getPathToObject(this.slide, this.position.slideIndex, [...parents, object]);
    if (path?.childIndices.join() !== this.selection?.path.childIndices.join()) {
      this.isChangingOriginal = false;
    }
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
      this.showTab("properties");
      const input = this.panel.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)");
      input?.focus();
      input?.select();
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (isTyping(event.target)) {
      return;
    }
    const isInTimeline = (selector: string) =>
      event.target instanceof Element && event.target.closest(`.timeline ${selector}`) !== null;
    if (event.key === " ") {
      // Other buttons are pressed by this key
      if (!(event.target instanceof HTMLButtonElement) || isInTimeline("ol")) {
        event.preventDefault();
        this.play();
      }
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
      if (isInTimeline(".builds")) {
        void this.removeAnimation(null);
      } else if (isInTimeline(".parts")) {
        void this.removeAnimation(this.activePartIndex);
      } else if (this.selection !== null) {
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
    this.stopPlaying();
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
        const { currentValue, holder, isNew } = this.getTarget(selection.object, key);
        return typeof currentValue === "number"
          ? [{ key, props: holder.props, initialValue: currentValue, isNew, getValue }]
          : [];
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
        (drag.properties[index]!.isNew || /^-?[\d._]+$/.test(text ?? "")) &&
        choice.copyCount <= size!.choice!.copyCount
      );
    });
    return true;
  }

  /** Moves the selected object a little, saving it once there haven't been more movements for a while. */
  private nudge(x: number, y: number): void {
    if (this.isBusy || this.selection === null || this.isLocked()) {
      return;
    }
    this.stopPlaying();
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
      drag.properties.forEach(restoreProperty);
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
      this.isBusy ||
      this.isLocked()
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
        currentValue: this.getTarget(selection.object, key).currentValue,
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
    const { buildIndex } = this.position;
    const canAnimate =
      buildIndex > 0 &&
      !this.isChangingOriginal &&
      Object.keys(values).every((key) => {
        const { holder } = this.getTarget(selection.object, key);
        return !holder.isAnimation && getValueCode(key, values[key]) !== null;
      });
    this.isBusy = false;
    await this.applyEdit(selection, edit, api.edit, () => {
      const messages = [
        edit.subject !== "" &&
          `${edit.items.length > 0 ? "Changed" : verb} ${edit.subject}${getUsageText(users)}.`,
        edit.replacedCode !== null && `Replaced “${edit.replacedCode}” with a fixed value.`,
      ].filter((message) => message !== false);
      if (messages.length > 0 || alternative !== null || canAnimate) {
        this.showNote(
          messages.join(" ") ||
            (canAnimate
              ? `${verb} this from the start of the slide.`
              : `${verb} only this object.`),
          alternative !== null && this.createAlternativeButton(selection, alternative),
          canAnimate &&
            createElement("button", { onclick: () => void this.animateInstead(values) }, [
              `Animate in build ${buildIndex} instead`,
            ]),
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
    this.cancelPlayback();
    this.previewChanges = Object.entries(values).map(([key, value]) => {
      const { currentValue, holder, isNew } = this.getTarget(object, key);
      return { key, props: holder.props, value, initialValue: currentValue, isNew };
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
    this.previewChanges.forEach(restoreProperty);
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
    if (this.isBusy || this.isLocked()) {
      return;
    }
    this.isBusy = true;
    this.stopPlaying();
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
    if (!this.isBusy && !this.isLocked()) {
      this.hideNote();
      await this.tryRequest(api[method]());
    }
  }

  private async tryRequest(request: Promise<HistoryState>): Promise<HistoryState | null> {
    try {
      const history = await request;
      this.undoButton.disabled = !history.canUndo;
      this.redoButton.disabled = !history.canRedo;
      if (history.didChange) {
        this.onFilesChange();
      }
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

  // Animations

  /** What happens in the current build. */
  private get parts(): Animation[] {
    return getParts(this.slide?.animations[this.position.buildIndex - 1]);
  }

  private get activeAnimation(): Animation | null {
    return this.activePartIndex === null ? null : (this.parts[this.activePartIndex] ?? null);
  }

  /** The animation that changes to the selected object go to, if they aren't to the slide itself. */
  private get changedAnimation(): ObjectAnimation | null {
    const { activeAnimation, isChangingOriginal, selection } = this;
    return !isChangingOriginal &&
      activeAnimation !== null &&
      "object" in activeAnimation &&
      activeAnimation.object === selection?.object &&
      this.canChangeProperties(activeAnimation)
      ? activeAnimation
      : null;
  }

  /** Returns which part of the current build changes to an object should go to, if any. */
  private getPartIndex(object: SlideObject | null): number | null {
    const isForObject = (animation: Animation | null) =>
      animation !== null && "object" in animation && animation.object === object;
    if (isForObject(this.activeAnimation)) {
      return this.activePartIndex;
    }
    const index = this.parts.findIndex(
      (animation) => isForObject(animation) && this.canChangeProperties(animation),
    );
    return index === -1 ? null : index;
  }

  /** Returns the call to one of Presenter.js's functions that creates an animation, if it's ours. */
  private getAnimationCall(animation: Animation): SiteInfo | null {
    const call = this.getLocations(animation).find(({ library }) => library !== "presenter");
    const frames = this.session?.runtime.framesByObject.get(animation) ?? [];
    const isResult = frames.some(({ result, site }) => site === call?.id && result === "");
    return call?.library === null && isResult && ANIMATION_FUNCTIONS.has(getFunctionName(call))
      ? call
      : null;
  }

  /** Whether an animation says which properties it changes, unlike something like `FadeIn`. */
  private canChangeProperties(animation: Animation): boolean {
    const call = this.getAnimationCall(animation);
    return call !== null && ["Animate", "Update"].includes(getFunctionName(call));
  }

  private getBuild(buildIndex: number): FoundBuild | null {
    const { session, slide } = this;
    const build = slide?.animations[buildIndex - 1];
    const found =
      session && slide && findItem(session.runtime, slide.animations, buildIndex - 1, true);
    return build === undefined || !found
      ? null
      : { found, item: found.item, isList: Array.isArray(build) };
  }

  /** Returns the code for part of the current build, or null if it's created along with others. */
  private getPart(partIndex: number): FoundItem | null {
    const { session } = this;
    const build = this.slide?.animations[this.position.buildIndex - 1];
    return session && Array.isArray(build)
      ? findItem(session.runtime, build, partIndex, true)
      : null;
  }

  /** Returns the code for part of the current build if it can be moved or removed on its own. */
  private getEditablePart(partIndex: number): FoundItem | null {
    const build = this.getBuild(this.position.buildIndex);
    const part = this.getPart(partIndex);
    // A list that's in a function or a loop could be part of other builds too
    const isInBuild = build !== null && part?.parentSite === build.item.list;
    return isInBuild ? part : null;
  }

  /** The current build's animations, along with any others that the same code creates. */
  private get partGroups(): PartGroup[] {
    const groups: PartGroup[] = [];
    const { length } = this.parts;
    for (let startIndex = 0; startIndex < length;) {
      const count = this.getPart(startIndex)?.count ?? length - startIndex;
      groups.push({ startIndex, count });
      startIndex += count;
    }
    return groups;
  }

  private getPartGroup(partIndex: number): PartGroup {
    return this.partGroups.findLast(({ startIndex }) => startIndex <= partIndex)!;
  }

  /** Returns names for what some animations do and what they're for. */
  private describeAnimations(animations: Animation[]): { name: string; label: string } {
    const first = animations.find(({ type }) => type !== "Pause") ?? animations[0];
    if (first === undefined) {
      return { name: "Empty", label: "" };
    }
    const objects = new Set(
      animations.flatMap((animation) => ("object" in animation ? [animation.object] : [])),
    );
    const call = this.getLocations(first).find(({ library }) => library === null);
    const [, component, method] = /^(.+)\.(\w+)$/.exec(call?.callee ?? "") ?? [];
    const isMethod = method !== undefined && !ARRAY_METHOD.test(call!.callee);
    if (animations.length > 1 && isMethod && !ANIMATION_FUNCTIONS.has(method)) {
      return { name: method, label: component! };
    }
    const label =
      objects.size > 1
        ? `${objects.size} objects`
        : "object" in first
          ? this.getLabel(first.object)
          : "";
    return { name: getAnimationName(first), label };
  }

  private updateTimeline(): void {
    const { slide } = this;
    if (slide === null) {
      return;
    }
    const builds = slide.animations.map((build, index): TimelineBuild => {
      const { session } = this;
      const parts = getParts(build);
      const item = session && Array.isArray(build) && findItem(session.runtime, build, 0, true);
      const count = item ? item.count : parts.length;
      const { label, name } = this.describeAnimations(parts.slice(0, count));
      const extra = parts.length > count ? ` +${parts.length - count}` : "";
      return {
        label: (label === "" ? name : `${name} – ${label}`) + extra,
        canMove: this.getBuild(index + 1)?.found.count === 1,
      };
    });
    const schedule = getSchedule(slide.animations[this.position.buildIndex - 1]);
    const parts = this.partGroups.map(({ count, startIndex }): TimelinePart => {
      const scheduled = schedule.slice(startIndex, startIndex + count);
      const { animation, base } = scheduled[0]!;
      const { type } = animation;
      const canTime = count === 1 && this.getAnimationCall(animation) !== null;
      const start = Math.min(...scheduled.map((part) => part.start));
      const end = Math.max(...scheduled.map((part) => part.end));
      return {
        ...this.describeAnimations(scheduled.map((part) => part.animation)),
        base,
        start,
        end,
        kind: start === end ? "change" : count === 1 && type === "Pause" ? "pause" : "animation",
        timings: !canTime
          ? []
          : type === "Animate"
            ? ["duration", "delay"]
            : type === "Pause"
              ? ["duration"]
              : [],
        canMove: this.getEditablePart(startIndex) !== null,
      };
    });
    const activeIndex = this.partGroups.findIndex(
      ({ count, startIndex }) =>
        this.activePartIndex !== null &&
        this.activePartIndex >= startIndex &&
        this.activePartIndex < startIndex + count,
    );
    this.timeline.update(
      builds,
      this.position.buildIndex,
      parts,
      activeIndex === -1 ? null : activeIndex,
    );
  }

  private selectPart(partIndex: number): void {
    if (this.finishNudge() || this.isBusy) {
      return;
    }
    const animation = this.parts[partIndex];
    this.isChangingOriginal = false;
    if (animation?.type === "Pause") {
      this.select(this.selection?.object ?? null, this.selection?.parents, partIndex);
      return;
    }
    const { count } = this.getPartGroup(partIndex);
    const fullAncestry = animation && findAncestry(this.slide!.objects, animation.object);
    // The same code usually animates several parts of a component, so this selects all of it
    const ancestry = count > 1 ? fullAncestry?.slice(0, 1) : fullAncestry;
    this.select(ancestry?.at(-1) ?? null, ancestry?.slice(0, -1) ?? [], partIndex);
  }

  private createAnimationMenu(isNewBuild: boolean, close: () => void): Child[] {
    const { selection } = this;
    const createList = (title: string, choices: AnimationChoice[]) =>
      createElement("section", {}, [
        createElement("h3", {}, [title]),
        createElement(
          "ul",
          {},
          choices.map((choice) =>
            createElement("li", {}, [
              createElement(
                "button",
                {
                  title: choice.title,
                  onclick: () => {
                    close();
                    void this.addAnimation(choice, isNewBuild);
                  },
                },
                [choice.name],
              ),
            ]),
          ),
        ),
      ]);
    const pause: AnimationChoice = {
      name: "Pause",
      title: "Wait before whatever comes next",
      startKey: null,
      create: () => ({ type: "Pause", duration: DEFAULT_PAUSE }),
    };
    const pauseList = isNewBuild ? [] : [createList("Timing", [pause])];
    if (selection === null) {
      return [
        createElement("p", {}, ["Select an object on the slide to animate it."]),
        ...pauseList,
      ];
    }

    const { object } = selection;
    const simple = (
      type: Extract<NewAnimation["type"], "FadeIn" | "FadeOut" | "Show" | "Hide">,
      name: string,
      title: string,
    ): AnimationChoice => ({
      name,
      title,
      startKey: type === "FadeIn" || type === "Show" ? "opacity" : null,
      create: (reference) => ({ type, object: reference }),
    });
    const complete = (name: string, title: string, key: string, text: string): AnimationChoice => ({
      name,
      title,
      startKey: key,
      create: (reference) => ({
        type: "Animate",
        object: reference,
        properties: [{ key, text }],
        imports: [],
      }),
    });
    const methods = createElement("div");
    void this.addMethodChoices(selection, methods, createList);
    return [
      createElement("p", {}, [this.getLabel(object)]),
      createList("Appear", [
        simple("FadeIn", "Fade in", "Fade in gradually"),
        simple("Show", "Show", "Appear all at once"),
        ...("drawn" in object ? [complete("Draw", "Draw the outline", "drawn", "1")] : []),
        ...(object.objectType === "Text"
          ? [complete("Type", "Show one letter at a time", "length", "null")]
          : []),
      ]),
      createList("Change", [this.createChangeChoice([])]),
      createList("Disappear", [
        simple("FadeOut", "Fade out", "Fade out gradually"),
        simple("Hide", "Hide", "Disappear all at once"),
      ]),
      methods,
      ...pauseList,
    ];
  }

  private createChangeChoice(properties: [key: string, value: unknown][]): AnimationChoice {
    const codes = properties.flatMap(([key, value]) => {
      const code = getValueCode(
        key,
        typeof value === "number" ? simplifyNumber(value, 0.5) : value,
      );
      return code ? [{ key, ...code }] : [];
    });
    return {
      name: "Move or change",
      title: "Change this object’s position, size, color, or anything else about it",
      startKey: null,
      create: (reference) => ({
        type: "Animate",
        object: reference,
        properties: codes.map(({ key, text }) => ({ key, text })),
        imports: codes.flatMap(({ imports }) => imports),
      }),
    };
  }

  /** Adds a component's own animations to a menu. */
  private async addMethodChoices(
    selection: Selection,
    element: HTMLElement,
    createList: (title: string, choices: AnimationChoice[]) => HTMLElement,
  ): Promise<void> {
    const [call] = await this.loadSlideCalls(this.slide!);
    if (call === undefined) {
      return;
    }
    try {
      const object = this.getReference(selection);
      const methods = await api.getAnimationMethods({ slide: call.id, object });
      if (methods.length > 0) {
        const choices = methods.map(({ description, name }) => ({
          name,
          title: description,
          startKey: null,
          create: (): NewAnimation => ({ type: "method", object, name }),
        }));
        element.replaceChildren(createList("From this component", choices));
      }
    } catch (error) {
      // Everything else in the menu still works
      console.warn(error);
    }
  }

  private getReference(selection: Selection): ObjectReference {
    const { object, parents } = selection;
    const { callCounts, framesByObject } = this.session!.runtime;
    const found = this.findSelectedItem(selection);
    const calls = (framesByObject.get(object) ?? []).flatMap(({ result, site }) =>
      result !== null && callCounts.get(site) === 1 ? [{ site, result }] : [],
    );
    const offset = this.getSiblings(parents).indexOf(object) - (found?.startIndex ?? 0);
    const item = found?.listCount === 1 ? { ...found.item, offset, count: found.count } : null;
    return { calls, item };
  }

  /** Returns where a new animation goes, and where it'll be, or null if there isn't anywhere. */
  private getPlace(
    isNewBuild: boolean,
  ): { place: AnimationPlace; buildIndex: number; partIndex: number } | null {
    const { buildIndex } = this.position;
    if (isNewBuild && buildIndex === 0) {
      return { place: { type: "build", after: null }, buildIndex: 1, partIndex: 0 };
    }
    const build = this.getBuild(buildIndex);
    if (build === null || (!isNewBuild && build.found.count > 1)) {
      return null;
    }
    const { found, isList, item } = build;
    if (isNewBuild) {
      const place: AnimationPlace = { type: "build", after: item };
      return { place, buildIndex: found.startIndex + found.count + 1, partIndex: 0 };
    }
    const after = this.activePartIndex === null ? null : this.getEditablePart(this.activePartIndex);
    return {
      place: { type: "part", build: { item, isList }, after: after?.item ?? null },
      buildIndex,
      partIndex: after === null ? this.parts.length : after.startIndex + after.count,
    };
  }

  private async addAnimation(choice: AnimationChoice, isNewBuild: boolean): Promise<void> {
    const { selection, session, slide } = this;
    if (session === null || slide === null || this.isBusy) {
      return;
    }
    const [call] = await this.loadSlideCalls(slide);
    if (selection !== null) {
      await this.loadInfos(selection.object);
      await this.loadTraces(selection.object);
    }
    if (this.session !== session || this.slide !== slide) {
      return;
    }
    const target = this.getPlace(isNewBuild);
    if (call === undefined || target === null) {
      this.showNote(
        "This slide’s animations are created by other code, so they can’t be changed here.",
      );
      return;
    }

    const { startKey } = choice;
    const { buildIndex, partIndex, place } = target;
    const start =
      startKey === null || selection === null
        ? null
        : this.planStart(selection.object, startKey, buildIndex);
    const { slideIndex } = this.position;
    const partCount = slide.animations.flat().length;
    const isCorrect = ({ presentation }: Session) => {
      const object = selection && getObjectAtPath(presentation, selection.path);
      return (
        presentation.slides[slideIndex]!.animations.flat().length > partCount &&
        (!start?.changes || (object as Record<string, unknown> | null)?.[startKey!] === 0)
      );
    };
    const animation = choice.create(
      selection === null ? { calls: [], item: null } : this.getReference(selection),
    );
    const changes = start?.changes ?? [];
    await this.send(() => api.addAnimation({ slide: call.id, animation, place, changes }), {
      isCorrect,
      position: { slideIndex, buildIndex },
      partIndex,
      onFinish: () => {
        const isEmpty =
          this.activeAnimation !== null &&
          "props" in this.activeAnimation &&
          Object.keys(this.activeAnimation.props).length === 0;
        if (start?.isBlocked) {
          this.showNote(
            "This object is already visible, and shares its code with others, so it couldn’t be hidden beforehand.",
          );
        } else if (isEmpty) {
          this.showNote(
            `Now move, resize, or change this object to how it should be after build ${buildIndex}.`,
          );
        }
        this.play();
      },
    });
  }

  /**
   * Works out how to make an object start out hidden, so that an animation can show it. There's
   * nothing to do if it's hidden already, or if an earlier animation changes whether it is.
   */
  private planStart(
    object: SlideObject,
    key: string,
    buildIndex: number,
  ): { changes: Change[] | null; isBlocked: boolean } | null {
    const { runtime } = this.session!;
    const isChanged = getHolder(this.slide!, buildIndex - 1, object, key).isAnimation;
    const props = object as unknown as Record<string, unknown>;
    if (isChanged || props[key] === 0) {
      return null;
    }
    const trace = this.traces.get(object)?.[key];
    const holder = { source: object, props, isAnimation: false };
    const source = getPropertySource(runtime, trace, holder, key, this.isEditingTemplate);
    const plan = planEdit(
      runtime,
      // An object without a value for this is as it would be with all of it showing
      [{ key, value: 0, currentValue: props[key] ?? 1, source }],
      INPUT_SETTINGS,
    );
    const edit = [plan?.edit, plan?.alternative].find((option) => option?.subject === "");
    return { changes: edit?.changes ?? null, isBlocked: !edit };
  }

  /** Returns changes that show objects again if nothing is left to show them. */
  private async planEnd(removed: Animation[]): Promise<Change[]> {
    const { session, slide } = this;
    const remaining = slide!.animations.flat().filter((animation) => !removed.includes(animation));
    const changes: Change[] = [];
    for (const animation of removed) {
      for (const key of START_KEYS) {
        if (!("object" in animation) || !(key in animation.props)) {
          continue;
        }
        const { object } = animation;
        const props = object as unknown as Record<string, unknown>;
        const isShown = remaining.some(
          (other) =>
            "object" in other &&
            other.object === object &&
            key in other.props &&
            (other.props as Record<string, unknown>)[key] !== 0,
        );
        if (props[key] !== 0 || isShown) {
          continue;
        }
        await this.loadInfos(object);
        await this.loadTraces(object);
        const trace = this.traces.get(object)?.[key];
        const holder = { source: object, props, isAnimation: false };
        const source = getPropertySource(session!.runtime, trace, holder, key, false);
        changes.push(...[getRemoval(source, "0")].filter((change) => change !== null));
      }
    }
    return changes.filter(
      (change, index) =>
        changes.findIndex((other) => JSON.stringify(other) === JSON.stringify(change)) === index,
    );
  }

  /** Puts an object back to how it was, and changes it in the current build instead. */
  private async animateInstead(values: Record<string, unknown>): Promise<void> {
    const choice = this.createChangeChoice(Object.entries(values));
    await this.send(api.undo, {
      isCorrect: () => true,
      onFinish: () => void this.addAnimation(choice, false),
    });
  }

  /** Removes part of the current build, or all of it if there isn't an index. */
  private async removeAnimation(partIndex: number | null): Promise<void> {
    const { session, slide } = this;
    const { buildIndex, slideIndex } = this.position;
    const build = this.getBuild(buildIndex);
    const isWholeBuild = this.partGroups.length === 1;
    const part = partIndex === null || isWholeBuild ? null : this.getEditablePart(partIndex);
    if (slide === null || this.isBusy || buildIndex === 0) {
      return;
    }
    if (build === null || (part === null && partIndex !== null && !isWholeBuild)) {
      this.showNote("This is created by other code, so it can’t be removed here.");
      return;
    }
    const removed =
      part === null
        ? slide.animations
            .slice(build.found.startIndex, build.found.startIndex + build.found.count)
            .flat()
        : this.parts.slice(part.startIndex, part.startIndex + part.count);
    const changes = await this.planEnd(removed);
    if (this.session !== session) {
      return;
    }
    const partCount = slide.animations.flat().length - removed.length;
    const { found, isList, item } = build;
    await this.send(
      () => api.removeAnimation({ build: { item, isList }, part: part?.item ?? null, changes }),
      {
        isCorrect: ({ presentation }) =>
          presentation.slides[slideIndex]!.animations.flat().length === partCount,
        position: { slideIndex, buildIndex: part === null ? found.startIndex : buildIndex },
        partIndex: null,
        onFinish: () => {
          if (part !== null ? part.count > 1 : found.count > 1) {
            this.showNote(`Removed ${removed.length} animations that the same code creates.`);
          }
        },
      },
    );
  }

  private async moveBuild(from: number, to: number): Promise<void> {
    const build = this.getBuild(from);
    const target = this.getBuild(to);
    if (build === null || target === null || build.found.item.index === target.found.item.index) {
      return;
    }
    const { count, startIndex } = target.found;
    const buildIndex = (to > from ? startIndex + count - build.found.count : startIndex) + 1;
    await this.rearrange(() => api.moveItem(build.item, target.item.index), buildIndex, null);
  }

  private async movePart(from: number, to: number): Promise<void> {
    this.selectPart(from);
    const part = this.getEditablePart(from);
    const target = this.getEditablePart(to);
    if (part === null || target === null || part.item.index === target.item.index) {
      return;
    }
    const partIndex = to > from ? target.startIndex + target.count - part.count : target.startIndex;
    await this.rearrange(
      () => api.moveItem(part.item, target.item.index),
      this.position.buildIndex,
      partIndex,
    );
  }

  /** Moves part of the current build to the end of another one, or to a new one after this. */
  private async movePartToBuild(partIndex: number, buildIndex: number | null): Promise<void> {
    this.selectPart(partIndex);
    const build = this.getBuild(this.position.buildIndex);
    const isWholeBuild = this.partGroups.length === 1;
    const part = isWholeBuild ? null : this.getEditablePart(partIndex);
    if (build === null || (part === null && (!isWholeBuild || buildIndex === null))) {
      this.showNote(
        isWholeBuild
          ? "This is already in a build of its own."
          : "This is created along with other animations, so it can only be moved in the code.",
      );
      return;
    }
    const current = this.position.buildIndex;
    if (buildIndex === null) {
      const place: AnimationPlace = { type: "build", after: build.item };
      await this.moveAnimation(build, part!.item, place, current + 1, 0);
    } else {
      await this.moveToBuild(build, part?.item ?? null, buildIndex);
    }
  }

  private async joinPreviousBuild(): Promise<void> {
    const build = this.getBuild(this.position.buildIndex);
    if (build !== null) {
      await this.moveToBuild(build, null, this.position.buildIndex - 1);
    }
  }

  /** Moves part of the current build to the end of another one, or all of it if it's null. */
  private async moveToBuild(
    build: FoundBuild,
    part: ListItem | null,
    buildIndex: number,
  ): Promise<void> {
    const target = this.getBuild(buildIndex);
    if (target === null || target.found.count > 1 || build.found.count > 1) {
      this.showNote("These builds are created by other code, so they can’t be combined here.");
      return;
    }
    const { isList, item } = target;
    const place: AnimationPlace = { type: "part", build: { item, isList }, after: null };
    // The build goes away if there's nothing left in it
    const isRemoved = part === null && buildIndex > this.position.buildIndex;
    const partIndex = getParts(this.slide!.animations[buildIndex - 1]).length;
    await this.moveAnimation(build, part, place, buildIndex - (isRemoved ? 1 : 0), partIndex);
  }

  private async moveAnimation(
    { isList, item }: FoundBuild,
    part: ListItem | null,
    place: AnimationPlace,
    buildIndex: number,
    partIndex: number,
  ): Promise<void> {
    const [call] = await this.loadSlideCalls(this.slide!);
    if (call !== undefined) {
      await this.rearrange(
        () => api.moveAnimation({ slide: call.id, build: { item, isList }, part, place }),
        buildIndex,
        partIndex,
      );
    }
  }

  /** Changes the order of animations, or which builds they're in, and then shows one of them. */
  private async rearrange(
    send: () => Promise<HistoryState>,
    buildIndex: number,
    partIndex: number | null,
  ): Promise<void> {
    const { slideIndex } = this.position;
    const partCount = this.slide!.animations.flat().length;
    await this.send(send, {
      isCorrect: ({ presentation }) =>
        presentation.slides[slideIndex]!.animations.flat().length === partCount,
      position: { slideIndex, buildIndex },
      partIndex,
      onFinish: () => {},
    });
  }

  private changeTiming(partIndex: number, { key, value }: Timing): Promise<void> {
    return this.setAnimationOption(partIndex, key, String(value), [], (animation) =>
      areEqual((animation as unknown as Record<string, unknown>)[key], value),
    );
  }

  private async setAnimationOption(
    partIndex: number,
    key: string,
    text: string,
    imports: string[],
    isCorrect: (animation: Animation) => boolean,
  ): Promise<void> {
    this.selectPart(partIndex);
    const animation = this.parts[partIndex];
    const call = animation && this.getAnimationCall(animation);
    if (!call) {
      return;
    }
    const { buildIndex, slideIndex } = this.position;
    const copyCount = this.session!.runtime.callCounts.get(call.id) ?? 1;
    await this.send(() => api.setAnimationOption({ site: call.id, key, text, imports }), {
      isCorrect: ({ presentation }) => {
        const build = presentation.slides[slideIndex]!.animations[buildIndex - 1];
        const changed = getParts(build)[partIndex];
        return changed !== undefined && isCorrect(changed);
      },
      partIndex,
      onFinish: () => {
        if (copyCount > 1) {
          this.showNote(`Changed all ${copyCount} animations that use this code.`);
        }
        this.play();
      },
    });
  }

  /** Lists what can be changed about the part of the build that's selected. */
  private async createAnimationSection(): Promise<HTMLElement[]> {
    const { activeAnimation: animation, activePartIndex: partIndex } = this;
    if (animation === null || partIndex === null) {
      return [];
    }
    const { buildIndex } = this.position;
    const call = this.getAnimationCall(animation);
    const locations = this.getLocations(animation).filter(({ library }) => library === null);
    // Other code that creates animations can have its own options, like a component's functions
    const creators = locations.filter(({ callee }) => !ARRAY_METHOD.test(callee));
    const otherCalls = call === null ? await this.loadComponentCalls(creators.slice(0, 1)) : [];
    const location = call ?? locations[0];
    const isWholeBuild = this.partGroups.length === 1;
    const part = isWholeBuild ? null : this.getEditablePart(partIndex);
    const canRemove = isWholeBuild ? this.getBuild(buildIndex) !== null : part !== null;
    const group = this.getPartGroup(partIndex);
    const { name } = this.describeAnimations(
      this.parts.slice(group.startIndex, group.startIndex + group.count),
    );
    const isChanging = this.changedAnimation !== null;
    const canChange =
      "object" in animation &&
      animation.object === this.selection?.object &&
      this.canChangeProperties(animation);
    return [
      createElement("h2", {}, [`${name} in build ${buildIndex}`]),
      ...(location === undefined ? [] : [this.createLocationButton(location)]),
      this.createActions([
        [
          "Own build",
          "Move this to a build of its own, after this one",
          () => this.movePartToBuild(partIndex, null),
          part !== null,
        ],
        [
          "Join previous build",
          "Make everything in this build happen as part of the one before it",
          () => this.joinPreviousBuild(),
          buildIndex > 1 && this.getBuild(buildIndex)?.found.count === 1,
        ],
        [
          part !== null && part.count > 1 ? `Remove all ${part.count}` : "Remove",
          "Remove this animation",
          () => this.removeAnimation(partIndex),
          canRemove,
        ],
      ]),
      ...(call === null ? [] : [this.createTimingList(animation, partIndex)]),
      ...otherCalls.flatMap((otherCall) => {
        const options = otherCall.options.filter(
          (option) => !MINOR_ANIMATION_KEYS.has(option.name),
        );
        return this.createOptions({ ...otherCall, options }, true, () => true);
      }),
      ...(canChange
        ? [
            createElement("p", { className: "lock" }, [
              isChanging
                ? `Changes to this object are how it ends up in build ${buildIndex}.`
                : "Changes to this object are for the slide itself, from the start.",
              createElement(
                "button",
                {
                  onclick: () => {
                    this.isChangingOriginal = isChanging;
                    this.showSelection();
                    void this.updatePanel();
                  },
                },
                [isChanging ? "Change the slide itself" : `Change build ${buildIndex}`],
              ),
            ]),
          ]
        : []),
    ];
  }

  private createTimingList(animation: Animation, partIndex: number): HTMLElement {
    const createRow = (name: string, title: string, input: HTMLElement) => {
      input.setAttribute("aria-label", name);
      return [createElement("dt", { title }, [name]), createElement("dd", { title }, [input])];
    };
    const createTimeInput = (key: Timing["key"], value: number) => {
      const input = createElement("input", {
        type: "number",
        min: "0",
        step: "any",
        value: String(value),
        onchange: () => {
          const newValue = input.valueAsNumber;
          if (newValue >= 0 && newValue !== value) {
            void this.changeTiming(partIndex, { key, value: newValue });
          }
        },
      });
      return input;
    };
    const rows: HTMLElement[] = [];
    if (animation.type !== "Update") {
      const { duration } = animation;
      rows.push(...createRow("duration", "In milliseconds", createTimeInput("duration", duration)));
    }
    if (animation.type === "Animate") {
      const { block, delay, easing } = animation;
      const member = getEasingMember(easing);
      const select = createElement(
        "select",
        {
          onchange: () =>
            void this.setAnimationOption(
              partIndex,
              "easing",
              `Easing.${select.value}`,
              ["Easing"],
              (changed) =>
                changed.type === "Animate" && getEasingMember(changed.easing) === select.value,
            ),
        },
        [
          ...(member === null
            ? [createElement("option", { value: "", selected: true, disabled: true }, ["Custom"])]
            : []),
          ...EASING_CHOICES.map((choice) =>
            createElement("option", { value: choice.member, selected: choice.member === member }, [
              choice.name,
            ]),
          ),
        ],
      );
      const checkbox = createElement("input", {
        type: "checkbox",
        checked: block,
        onchange: () =>
          void this.setAnimationOption(
            partIndex,
            "block",
            String(checkbox.checked),
            [],
            (changed) => changed.type === "Animate" && changed.block === checkbox.checked,
          ),
      });
      const call = this.getAnimationCall(animation)!;
      const isCopied = (this.session!.runtime.callCounts.get(call.id) ?? 1) > 1;
      rows.push(
        // Copies often have a different delay each, which changing them all would lose
        ...(isCopied ? [] : createRow("delay", "In milliseconds", createTimeInput("delay", delay))),
        ...createRow("easing", "How the speed changes", select),
        ...createRow("wait", "Finish this before starting whatever comes next", checkbox),
      );
    }
    return createElement("dl", {}, rows);
  }

  // Settings

  private get settings(): ReturnType<typeof combineSettings> {
    return combineSettings(this.settingsFiles);
  }

  private async loadSettings(): Promise<void> {
    try {
      this.settingsFiles = await api.getSettings();
    } catch (error) {
      this.showMessage(error instanceof Error ? error.message : String(error), true);
    }
    this.showSettings();
  }

  /** Makes everything match the settings, besides what only looks at them when it's needed. */
  private showSettings(): void {
    const { showTimeline, timelineHeight } = this.settings;
    this.timeline.setLayout({ isVisible: showTimeline, height: timelineHeight });
    this.updateComposer();
  }

  private async openSettings(): Promise<void> {
    // The files could have been changed by hand
    await this.loadSettings();
    this.settingsDialog.open();
  }

  private async changeSettings(scope: SettingsScope, changes: SettingsChanges): Promise<void> {
    const getDirectories = () =>
      this.agents.map(({ id }) => combineAgentSettings(this.settingsFiles, id).configDirectory);
    const directories = getDirectories();
    try {
      this.settingsFiles = await api.changeSettings({ scope, changes });
    } catch (error) {
      this.showMessage(error instanceof Error ? error.message : String(error), true);
    }
    this.showSettings();
    if (getDirectories().join("\n") !== directories.join("\n")) {
      // Another profile can have a different account and models
      await this.loadAgents();
    }
  }

  /** Changes settings wherever they're already set, so that the change has an effect. */
  private async saveSettings(changes: Omit<SettingsChanges, "agents">): Promise<void> {
    const { settings } = this.settingsFiles.project;
    const isInProject = Object.keys(changes).some((key) => key in settings);
    await this.changeSettings(isInProject ? "project" : "global", changes);
  }

  private async saveAgentSettings(changes: Partial<AgentSettings>): Promise<void> {
    const agent = this.composerAgent?.id;
    if (agent === undefined) {
      return;
    }
    const settings = this.settingsFiles.project.settings.agents?.[agent] ?? {};
    const isInProject = Object.keys(changes).some((key) => key in settings);
    await this.changeSettings(isInProject ? "project" : "global", {
      agents: { [agent]: changes },
    });
  }

  // Agents

  /** Whether an agent is making changes, which explains that it is if so. */
  private isLocked(): boolean {
    if (this.isAgentRunning) {
      this.showNote("Wait for the change that’s being made, or stop it first.");
    }
    return this.isAgentRunning;
  }

  private setAgentRunning(isAgentRunning: boolean): void {
    this.isAgentRunning = isAgentRunning;
    // Moving between slides and builds still works
    this.panel.inert = isAgentRunning;
    this.overlay.inert = isAgentRunning;
    document.body.classList.toggle("agent-running", isAgentRunning);
    this.updateComposer();
  }

  private async loadAgents(): Promise<void> {
    try {
      this.agents = await api.getAgents();
    } catch (error) {
      console.warn(error);
    }
    this.tabs.hidden = this.agents.length === 0;
    this.updateComposer();
    this.settingsDialog.update();
  }

  /** The agent to start conversations with. */
  private get agent(): AgentInfo | undefined {
    return this.agents.find(({ id }) => id === this.settings.agent) ?? this.agents[0];
  }

  /** The conversation that the composer replies to, if it doesn't start one. */
  private get replyingTo(): Conversation | null {
    return this.panelTab === "conversations" ? this.conversations.current : null;
  }

  /** The agent that the composer writes to, which is always the same one for a conversation. */
  private get composerAgent(): AgentInfo | undefined {
    const id = this.replyingTo?.agent.id;
    return this.agents.find((agent) => agent.id === id) ?? this.agent;
  }

  /** Puts the composer with the conversation that it would reply to, or else below the slide. */
  private updateComposer(): void {
    const reply = this.replyingTo;
    if (reply !== null) {
      reply.isUnread = false;
    }
    const isWorking = this.conversations.all.some(({ isRunning }) => isRunning);
    const hasUnread = this.conversations.all.some(({ isUnread }) => isUnread);
    this.tabButtons.conversations.classList.toggle("unread", isWorking || hasUnread);

    const agent = this.composerAgent;
    if (agent === undefined) {
      return;
    }
    const slot = reply === null ? this.composerSlot : this.conversations.composerSlot;
    if (this.composer.element.parentElement !== slot) {
      slot.append(this.composer.element);
    }
    this.composer.update({
      agent,
      settings: combineAgentSettings(this.settingsFiles, agent.id),
      sendKey: this.settings.sendKey,
      isReply: reply !== null,
      isRunning: this.isAgentRunning,
    });
  }

  /** Continues the conversation that's open, or starts one, about what's on the screen. */
  private async sendPrompt(prompt: string): Promise<void> {
    const { session, slide } = this;
    if (this.finishNudge() || session === null || slide === null || this.isBusy) {
      this.showNote("Wait for the slide to finish loading, then try again.");
      return;
    }
    const agent = this.agent;
    const reply = this.replyingTo;
    if (reply === null && agent === undefined) {
      return;
    }
    const conversation =
      reply ?? this.conversations.add(shorten(prompt.split("\n")[0]!, MAX_TITLE_LENGTH), agent!);
    this.stopPlaying();
    this.hideNote();
    this.hideMessage();
    this.composer.clear();
    const image = this.getImage(session);
    await this.sendToAgent(conversation, prompt, this.getViewSummary(), async () => ({
      view: await this.describeView(slide, conversation),
      image,
    }));
  }

  /** Sends a message to an agent, and then shows what's different. */
  private async sendToAgent(
    conversation: Conversation,
    prompt: string,
    place: string,
    getContext: () => Promise<Pick<AgentRequest, "image" | "view">>,
  ): Promise<void> {
    const { agent } = conversation;
    const before = this.session?.presentation.slides.map(getSlideSummary) ?? [];
    const turn = new Turn(prompt, place);
    turn.setStatus("Starting…");
    this.clearUndoableTurn();
    conversation.turns.at(-1)?.removeActions();
    conversation.isRunning = true;
    this.setAgentRunning(true);
    this.conversations.addTurn(conversation, turn);
    if (this.conversations.current !== conversation) {
      this.conversations.open(conversation);
    }
    this.showTab("conversations");
    this.composer.focus();

    const { effort, modelId: model } = this.composer.getChoices();
    let result: AgentResult | null = null;
    let failure: string | null = null;
    try {
      const request: AgentRequest = {
        ...(await getContext()),
        agent: agent.id,
        prompt,
        model,
        effort,
        conversation: conversation.reference,
        canEditTemplates: this.isEditingTemplate,
      };
      conversation.news.clear();
      await api.runAgent(request, (event) => {
        this.conversations.change(conversation, () => {
          if (event.type === "conversation") {
            conversation.reference = event.conversation;
          } else if (event.type === "text") {
            turn.addText(event.text);
          } else if (event.type === "activity") {
            turn.setStatus(`${event.text}…`);
          } else {
            result = event;
          }
        });
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    await this.finishAgent(conversation, turn, before, result, failure);
  }

  private async finishAgent(
    conversation: Conversation,
    turn: Turn,
    before: SlideSummary[],
    result: AgentResult | null,
    failure: string | null,
  ): Promise<void> {
    const files = result?.files ?? [];
    const didLoad = files.length === 0 || (await this.waitForReload());
    conversation.isRunning = false;
    conversation.isUnread = !this.isOpen(conversation);
    this.setAgentRunning(false);
    this.conversations.update();
    if (result !== null) {
      this.undoButton.disabled = !result.history.canUndo;
      this.redoButton.disabled = !result.history.canRedo;
    }
    if (files.length > 0) {
      this.onFilesChange(conversation);
      this.undoableTurn = turn;
    }

    const error =
      result === null ? (failure ?? `${conversation.agent.name} stopped.`) : result.error;
    const undoButton =
      files.length > 0 &&
      createElement("button", { onclick: () => void this.undoTurn(conversation, turn) }, ["Undo"]);
    if (!didLoad) {
      const reason = this.loadError ?? this.getBuildError() ?? "it didn’t say why";
      const fixButton = createElement(
        "button",
        {
          onclick: () =>
            void this.sendToAgent(
              conversation,
              `The presentation doesn’t load now: ${reason}`,
              "",
              async () => ({
                view: {
                  slide: "Nothing, since it doesn't load",
                  build: "",
                  selection: null,
                  news: [...conversation.news],
                },
                image: null,
              }),
            ),
        },
        ["Ask to fix it"],
      );
      this.conversations.change(conversation, () =>
        turn.setStatus(`The presentation doesn’t load any more: ${reason}`, fixButton, undoButton),
      );
      return;
    }
    const names = files.map((file) => file.split("/").at(-1)).join(", ");
    const summary = files.length === 0 ? "No files changed." : `Changed ${names}.`;
    this.conversations.change(conversation, () =>
      turn.setStatus(error === null ? summary : `${error} ${summary}`, undoButton),
    );
    if (files.length > 0) {
      this.showChanges(before);
    }
  }

  private async undoTurn(conversation: Conversation, turn: Turn): Promise<void> {
    if (this.undoableTurn !== turn) {
      return;
    }
    await this.changeHistory("undo");
    // This is only still the turn to undo if undoing it didn't work
    if (this.undoableTurn !== turn) {
      turn.setStatus("Undone.");
      conversation.news.add("The person undid your last change.");
    }
  }

  private clearUndoableTurn(): void {
    this.undoableTurn?.removeActions();
    this.undoableTurn = null;
  }

  /** Keeps track of changes that conversations don't know about, besides one that made them. */
  private onFilesChange(source?: Conversation): void {
    this.clearUndoableTurn();
    for (const conversation of this.conversations.all) {
      if (conversation !== source) {
        conversation.news.add(
          "Some of the presentation's files have changed since your last message, so read them again before you edit them.",
        );
      }
    }
  }

  private isOpen(conversation: Conversation): boolean {
    return this.panelTab === "conversations" && this.conversations.current === conversation;
  }

  private showTab(tab: PanelTab): void {
    this.panelTab = tab;
    this.panel.hidden = tab !== "properties";
    this.conversations.element.hidden = tab !== "conversations";
    for (const [name, button] of Object.entries(this.tabButtons)) {
      button.ariaPressed = String(name === tab);
    }
    this.updateComposer();
    this.conversations.update();
  }

  /** Returns a short description of what's on the screen, to show next to a message about it. */
  private getViewSummary(): string {
    const { buildIndex, slideIndex } = this.position;
    return [
      `Slide ${slideIndex + 1}`,
      buildIndex > 0 && `build ${buildIndex}`,
      this.selection && this.getLabel(this.selection.object),
    ]
      .filter(Boolean)
      .join(" · ");
  }

  /** Waits for the presentation to load after its code changes, and returns whether it does. */
  private async waitForReload(): Promise<boolean> {
    const endTime = performance.now() + RELOAD_TIMEOUT;
    do {
      await new Promise((resolve) => window.setTimeout(resolve, RELOAD_DELAY));
    } while (
      this.session === null &&
      this.loadError === null &&
      this.getBuildError() === null &&
      performance.now() < endTime
    );
    return this.session !== null;
  }

  /** Returns the error that Vite shows on top of the presentation, if there is one. */
  private getBuildError(): string | null {
    const overlay = this.frame.contentDocument?.querySelector("vite-error-overlay");
    const message = overlay?.shadowRoot?.querySelector(".message-body")?.textContent;
    return message?.trim() || null;
  }

  /** Goes to the first slide or build that's different, and plays it if it's animated. */
  private showChanges(before: SlideSummary[]): void {
    const { session, slide } = this;
    if (session === null || slide === null || before.length === 0) {
      return;
    }
    const { slideIndex } = this.position;
    const { slides } = session.presentation;
    if (slides.length > before.length) {
      const titles = before.map(({ title }) => title);
      const newIndex = slides.findIndex(({ title }, index) => title !== titles[index]);
      this.goTo(newIndex === -1 ? slides.length - 1 : newIndex, 0);
      return;
    }
    const oldBuilds = before[slideIndex]?.builds ?? [];
    const buildIndex = getSlideSummary(slide).builds.findIndex(
      (build, index) => build !== oldBuilds[index],
    );
    if (slides.length === before.length && buildIndex !== -1) {
      this.goTo(slideIndex, buildIndex + 1);
      this.play();
    }
  }

  /** Describes what's on the screen, and where the code for it is. */
  private async describeView(slide: Slide, { news }: Conversation): Promise<AgentRequest["view"]> {
    const { position, selection, session } = this;
    const { size, slides } = session!.presentation;
    const { buildIndex, slideIndex } = position;
    const [slideCall] = await this.loadSlideCalls(slide);
    if (selection !== null) {
      await this.loadInfos(selection.object);
    }
    const describeLocation = (location: SiteInfo | undefined) =>
      location === undefined ? "" : `, ${location.displayPath}:${location.line}`;
    const title = slide.title ? ` “${slide.title}”` : "";
    const { parts } = this;
    const objects = parts.map((part) =>
      `${getAnimationName(part)} ${"object" in part ? this.getLabel(part.object) : ""}`.trim(),
    );
    const build = parts.length === 0 ? "before any animations" : [...new Set(objects)].join("; ");
    const buildLocation = parts
      .flatMap((part) => this.getLocations(part))
      .find(({ library }) => library === null);
    return {
      slide:
        `Slide ${slideIndex + 1} of ${slides.length}${title}${describeLocation(slideCall)} ` +
        `(${size.width} × ${size.height})`,
      build: `Build ${buildIndex} of ${slide.animations.length}: ${build}${describeLocation(buildLocation)}`,
      selection:
        selection &&
        this.getLabel(selection.object) +
          describeLocation(
            this.getLocations(selection.object).find(({ library }) => library === null),
          ),
      news: [...news],
    };
  }

  /** Returns a picture of the slide, unless it has something that the browser won't share. */
  private getImage({ renderer }: Session): string | null {
    const { canvas } = renderer.state;
    if (!canvas) {
      return null;
    }
    const scale = Math.min(1, AGENT_IMAGE_WIDTH / canvas.width);
    const copy = createElement("canvas", {
      width: Math.round(canvas.width * scale),
      height: Math.round(canvas.height * scale),
    });
    copy.getContext("2d")?.drawImage(canvas, 0, 0, copy.width, copy.height);
    try {
      return copy.toDataURL("image/png").split(",")[1] ?? null;
    } catch {
      return null;
    }
  }

  // Playback

  /** Plays the current build from its beginning. */
  private play(): void {
    this.stopPlaying();
    const duration = getDuration(this.slide?.animations[this.position.buildIndex - 1]);
    if (this.isBusy || this.drag !== null || duration === 0) {
      return;
    }
    const startTime = performance.now();
    const showFrame = () => {
      const time = performance.now() - startTime;
      if (time >= duration) {
        this.stopPlaying();
        return;
      }
      this.playFrame = window.requestAnimationFrame(showFrame);
      this.showTime(time);
    };
    showFrame();
  }

  private stopPlaying(): void {
    if (this.playFrame !== null) {
      this.cancelPlayback();
      this.refresh();
    }
  }

  private cancelPlayback(): void {
    window.cancelAnimationFrame(this.playFrame ?? 0);
    this.playFrame = null;
    this.timeline.showTime(null);
  }

  private seek(time: number | null): void {
    if (this.isBusy) {
      return;
    }
    this.cancelPlayback();
    if (time === null) {
      this.refresh();
    } else {
      this.showTime(time);
    }
  }

  /** Shows the slide partway through the current build. */
  private showTime(time: number): void {
    const { buildIndex, slideIndex } = this.position;
    this.session?.renderer.renderSlide(slideIndex, buildIndex, time);
    this.timeline.showTime(time);
    this.outline.hidden = true;
    this.showHover(null);
  }

  // Source code

  /** Loads information about the calls that objects and their animations came from. */
  private async loadInfos(...objects: SlideObject[]): Promise<void> {
    const { session, slide } = this;
    if (session === null || slide === null) {
      return;
    }
    const animated = slide.animations
      .flat()
      .flatMap((animation) => ("object" in animation ? [animation.object] : []));
    const sites = [...objects, ...animated, ...slide.animations.flat()]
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
          ? [{ source: animation, keys: Object.keys({ ...object, ...animation.props }) }]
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

  /**
   * Returns what to change to give an object's property a new value. That's whatever gives it the
   * value that it has now, unless part of the current build that could change it is selected.
   */
  private getTarget(object: SlideObject, key: string): PropertyTarget {
    const holder = getHolder(this.slide!, this.position.buildIndex, object, key);
    const currentValue = holder.props[key];
    const animation = object === this.selection?.object ? this.changedAnimation : null;
    const isInBuild = (this.parts as unknown[]).includes(holder.source);
    return animation === null || isInBuild
      ? { holder, currentValue, isNew: false }
      : {
          holder: { source: animation, props: animation.props, isAnimation: true },
          currentValue,
          isNew: true,
        };
  }

  private getSource(object: SlideObject, key: string): PropertySource {
    const { holder, isNew } = this.getTarget(object, key);
    const trace = this.traces.get(holder.source)?.[key];
    if (isNew) {
      return getNewPropertySource(this.session!.runtime, trace);
    }
    return getPropertySource(this.session!.runtime, trace, holder, key, this.isEditingTemplate);
  }

  /** Returns the calls to show as where an object or animation comes from. */
  private getLocations(source: object): SiteInfo[] {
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
    if (isCurrent()) {
      // Which animations can be changed is only known once there's information about them
      this.activePartIndex ??= this.getPartIndex(selection?.object ?? null);
      this.updateTimeline();
    }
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
    const animationSection = await this.createAnimationSection();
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
        ...animationSection,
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
      ...animationSection,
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
    const { holder, isNew } = this.getTarget(object, key);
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
    const hint = isNew
      ? null
      : holder.isAnimation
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
    return this.getCurrentObject(object) as unknown as Record<string, unknown>;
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
    this.outline.classList.toggle("animating", this.changedAnimation !== null);
    if (this.playFrame !== null) {
      this.outline.hidden = true;
      return;
    }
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

/** Enough about a slide to tell what's changed later on. */
interface SlideSummary {
  readonly title: string;
  readonly builds: string[];
}

function getSlideSummary({ animations, title }: Slide): SlideSummary {
  return {
    title,
    // Changes to an object aren't changes to the builds that animate it
    builds: animations.map((build) =>
      JSON.stringify(build, (key, value) => (key === "object" ? undefined : value)),
    ),
  };
}

function shorten(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`;
}

/** Puts a property back to how it was, or removes it if it wasn't there. */
function restoreProperty({
  initialValue,
  isNew,
  key,
  props,
}: Pick<PreviewChange, "initialValue" | "isNew" | "key" | "props">): void {
  if (isNew) {
    delete props[key];
  } else {
    props[key] = initialValue;
  }
}

function getFunctionName({ callee }: SiteInfo): string {
  return callee.split(".").at(-1)!;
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
