import "./editor.css";

import type {
  Anchor,
  BrowserCanvasRenderer,
  Color,
  Group,
  Presentation,
  Slide,
  SlideObject,
} from "presenter";

import type { Runtime, RuntimeHost } from "../runtime/runtime";
import {
  AgentEvent,
  AgentInfo,
  AgentRequest,
  AnimationPlace,
  BuildItem,
  Change,
  Attachment,
  Clip,
  CodeSaveResult,
  Component,
  DeckImage,
  ExportKind,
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
  ThemeGroup,
  ThemeValue,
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
import { Composer, getChoices } from "./Composer";
import { CodePanel } from "./CodePanel";
import {
  createExportContents,
  createImagesContents,
  createThemeContents,
  GridView,
} from "./deckTools";
import {
  Conversation,
  Conversations,
  forgetOldChanges,
  getSavedConversation,
  getTitle,
  Turn,
} from "./Conversations";
import { Child, createElement, isTyping } from "./dom";
import { Bounds, HitTester, isVisible, Point } from "./hitTesting";
import { getGrowthInPlace, getHandles, getResize, GetValue, Handle } from "./handles";
import { findItem, FoundItem } from "./lists";
import { getPalette, PaletteColor } from "./colorInput";
import { createEasingPicker } from "./easingPicker";
import { createIcon, IconName } from "./icons";
import { LOGO_SVG } from "./logo";
import { createShortcutsDialog } from "./shortcuts";
import { createField, groupProperties, makeScrubbable } from "./inspector";
import { Gap, getGaps, getSnapTargets, Guide, snap } from "./snapping";
import { confirmAction } from "./dialog";
import { ContextMenuItem, createComponentList, createMenuButton, showContextMenu } from "./menu";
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
import { createPropertyInput, FONT_LIST_ID } from "./propertyInput";
import { getAvailableArea } from "./placement";
import { SettingsDialog } from "./SettingsDialog";
import { SlideList } from "./SlideList";
import { Timeline, TimelineBuild, TimelinePart, Timing } from "./Timeline";
import {
  areEqual,
  getHexString,
  getPlainText,
  getTextContent,
  getValueCode,
  isColor,
  simplifyNumber,
} from "./values";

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
    object: SlideObject;
    key: string;
    props: Record<string, unknown>;
    initialValue: number;
    isNew: boolean;
    getValue: GetValue;
  }[];
  /** Where the other selected objects start out, which move along with the main one */
  readonly extraBounds: (Bounds | null)[];
  /** What the objects could line up with, once they start moving */
  snapTargets?: ReturnType<typeof getSnapTargets>;
  /** Where the things that it could be next to are, to show how far it is from them */
  neighbors?: Bounds[];
  hasMoved: boolean;
}

const ZOOM_STEP = 1.25;
const MAX_ZOOM = 4;

/** How close something has to be to line up with something else, in pixels on the screen. */
const SNAP_DISTANCE = 6;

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
/** The presentation's own options that can be changed */
const PRESENTATION_OPTIONS = ["title", "backgroundColor"];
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
type AgentResult = Extract<AgentEvent, { type: "finish" }>;

/** How long a reload can take to start after a file changes, in milliseconds */
/** How often to check whether the presentation has reloaded, in milliseconds */
const RELOAD_POLL_DELAY = 50;
/** How long a reload can take to start after files change, in milliseconds */
const RELOAD_START_TIMEOUT = 1500;
const AGENT_IMAGE_WIDTH = 960;
/** Where the tab that's open next to the slide is remembered */
const PANEL_TAB_KEY = "presenterEditor:panelTab";
/** The narrowest and widest that the panel next to the slide can be, in pixels */
const MIN_PANEL_WIDTH = 280;
const MAX_PANEL_PROPORTION = 0.6;
/** Space kept below the slide for the box to ask for a change, in pixels */
const COMPOSER_SPACE = 58;
/** How wide pictures of slides in conversations are, in pixels */
const THUMBNAIL_WIDTH = 240;
const MAX_TITLE_LENGTH = 80;

type PanelTab = "properties" | "prompts" | "code";
const PANEL_TABS: readonly PanelTab[] = ["code", "properties", "prompts"];

class Editor implements RuntimeHost {
  private session: Session | null = null;
  private position = { slideIndex: 0, buildIndex: 0 };
  private selection: Selection | null = null;
  /** Other objects that are selected along with the main one, which are always next to it */
  private extraPaths: ObjectPath[] = [];
  /** Outlines for the other objects that are selected */
  private extraOutlines: HTMLElement[] = [];
  /** How much bigger the slide is than it'd be if it fit in the window */
  private zoom = 1;
  private readonly zoomLabel = createElement("button", {
    className: "zoom-label",
    title: "Fit the slide in the window (⌘0)",
    onclick: () => this.setZoom(1),
  });
  /** An object that was copied, to paste */
  private clip: { clip: Clip; slideIndex: number } | null = null;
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
  private isEditingSharedCode = false;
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
    onContextMenu: (index, event) => this.showSlideMenu(index, event),
    onMove: (from, to) => void this.moveSlide(from, to),
  });
  private readonly timeline = new Timeline({
    addBuildButton: createMenuButton(
      [createIcon("plus")],
      "Add a build after this one",
      (close) => this.createAnimationMenu(true, close),
      "icon-button add-build",
    ),
    addPartButton: createMenuButton(
      [createIcon("plus"), "Animation"],
      "Add an animation that happens in this build",
      (close) => this.createAnimationMenu(false, close),
      "add-part",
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
  /** Starts conversations, over the slide */
  private readonly composer = this.createComposer(false);
  /** Continues the conversation that's open */
  private readonly replyComposer = this.createComposer(true);
  /** The composer that pointing to part of the slide was started from */
  private pointingComposer: Composer = this.composer;
  private readonly codePanel = new CodePanel({
    onRead: (file) => api.readCode({ file }),
    onSave: (file, before, code) => this.saveCode(file, before, code),
    onOpenInEditor: (file, line) => void api.openInEditor({ file, line, column: 1 }),
  });
  private readonly shortcutsDialog = createShortcutsDialog(() => ({
    sendKey: this.settings.sendKey,
    hasAgent: this.agent !== undefined,
  }));
  private readonly gridView = new GridView({
    onSelect: (index) => this.goTo(index, 0),
    onMove: (from, to) => void this.moveSlide(from, to),
    onClose: () => this.toggleGrid(false),
    getSections: () => this.getSlideSections(),
  });
  private readonly gridButton = createElement(
    "button",
    {
      className: "icon-button",
      title: "See all slides (`)",
      ariaLabel: "See all slides",
      onclick: () => this.toggleGrid(),
    },
    [createIcon("grid")],
  );
  /** What the code panel last showed, to know whether to scroll to it */
  private codeKey = "";
  /** Where to write a message that starts a conversation */
  private readonly composerSlot = createElement("div", { className: "composer-slot" });
  private readonly conversations = new Conversations({
    onOpen: () => this.updateComposer(),
    onUndo: (conversation, turn) => void this.undoTurn(conversation, turn),
    onDelete: ({ id }) => void api.deleteConversation({ id }).catch(console.warn),
    onNew: () => this.toggleComposer(true),
  });
  private readonly settingsDialog = new SettingsDialog({
    getFiles: () => this.settingsFiles,
    getAgents: () => this.agents,
    onChange: (scope, changes) => this.changeSettings(scope, changes),
    onAgentsChange: () => this.loadAgents(),
  });
  private readonly tabButtons: Record<PanelTab, HTMLButtonElement> = {
    properties: createElement(
      "button",
      { title: "Properties (2)", onclick: () => this.showTab("properties") },
      ["Properties"],
    ),
    prompts: createElement(
      "button",
      { title: "Prompts (3)", onclick: () => this.showTab("prompts") },
      ["Prompts"],
    ),
    code: createElement("button", { title: "Code (1)", onclick: () => this.showTab("code") }, [
      "Code",
    ]),
  };
  private readonly tabs = createElement("div", { className: "tabs" }, [
    this.tabButtons.code,
    this.tabButtons.properties,
    this.tabButtons.prompts,
  ]);
  private readonly panelResizer = createElement("div", {
    className: "panel-resizer",
    title: "Drag to resize",
    onpointerdown: (event) => this.startResizingPanel(event),
  });
  private readonly aside = createElement("aside");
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
    {
      className: "icon-button",
      disabled: true,
      title: "Undo (⌘Z)",
      ariaLabel: "Undo",
      onclick: () => this.changeHistory("undo"),
    },
    [createIcon("undo")],
  );
  private readonly redoButton = createElement(
    "button",
    {
      className: "icon-button",
      disabled: true,
      title: "Redo (⇧⌘Z)",
      ariaLabel: "Redo",
      onclick: () => this.changeHistory("redo"),
    },
    [createIcon("redo")],
  );
  /** Fonts that the presentation uses, to suggest */
  private readonly fontList = createElement("datalist", { id: FONT_LIST_ID });
  /** The colors that the presentation uses, once they've been counted */
  private palette: PaletteColor[] | null = null;
  /** The presentation's title */
  private readonly titleElement = createElement("button", {
    className: "deck-title",
    onclick: () => this.showPresentationOptions(),
  });
  private readonly sharedCodeLabel = createElement("span", {}, ["Edit shared code"]);
  private readonly sharedCodeButton = createElement(
    "button",
    {
      className: "shared-code-button",
      hidden: true,
      title: "Change code in libraries, which other presentations could be using too",
      ariaLabel: "Edit shared code",
      onclick: () => this.setEditingSharedCode(!this.isEditingSharedCode),
    },
    [createIcon("unlock"), this.sharedCodeLabel],
  );
  private readonly frame = createElement("iframe", { title: "Presentation" });
  /** A picture of the slide, shown while the presentation reloads */
  private readonly snapshot = createElement("canvas", { className: "snapshot", hidden: true });
  private readonly outline = createElement("div", { className: "outline", hidden: true });
  private readonly hoverOutline = createElement("div", {
    className: "outline hover",
    hidden: true,
  });
  /** Where the selected object is at the start of the build, if it moves during it */
  private readonly ghost = createElement("div", { className: "ghost", hidden: true });
  private readonly motionPath = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  /** What the ghost was last worked out for, since it takes drawing the slide again */
  private ghostKey: { session: Session; key: string; bounds: Bounds | null } | null = null;
  /** The part of the slide that's pointed to, to ask an agent about */
  private readonly areaBox = createElement("div", { className: "area-box", hidden: true });
  private area: { slideIndex: number; bounds: Bounds } | null = null;
  /** Where dragging out an area to point to started, while it's being dragged */
  private areaStart: Point | null = null;
  private isPointing = false;
  private readonly overlay = createElement("div", { className: "overlay" }, [
    this.areaBox,
    this.ghost,
    this.motionPath,
    this.hoverOutline,
    this.outline,
  ]);
  private readonly stage = createElement("div", { className: "stage" }, [
    this.frame,
    this.snapshot,
    this.overlay,
  ]);
  private readonly workspace = createElement("main", {}, [this.stage]);
  private readonly zoomControls = createElement("div", { className: "zoom-controls" }, [
    createElement(
      "button",
      {
        className: "icon-button",
        title: "Zoom out (⌘−)",
        ariaLabel: "Zoom out",
        onclick: () => this.setZoom(this.zoom / ZOOM_STEP),
      },
      [createIcon("zoomOut")],
    ),
    this.zoomLabel,
    createElement(
      "button",
      {
        className: "icon-button",
        title: "Zoom in (⌘+)",
        ariaLabel: "Zoom in",
        onclick: () => this.setZoom(this.zoom * ZOOM_STEP),
      },
      [createIcon("zoomIn")],
    ),
  ]);
  private readonly message = createElement("div", { className: "message", hidden: true });
  /** Says what an edit did, which can be ignored */
  private readonly note = createElement("div", { className: "message note", hidden: true });
  /** What's been typed after `g`, like in a presentation, or null if it isn't being typed */
  private goCommand: string | null = null;
  /** Where `g` then `b` goes back to */
  private previousPosition: { slideIndex: number; buildIndex: number } | null = null;
  private readonly goBox = createElement("div", {
    className: "message go-command",
    hidden: true,
    role: "status",
  });
  private readonly panel = createElement("div", { className: "properties" });

  start(): void {
    window.__presenterEditorHost = this;
    document.body.append(
      createElement("header", {}, [
        createElement("div", { className: "header-start" }, [createLogo(), this.titleElement]),
        createElement("div", { className: "header-tools" }, [
          createMenuButton(
            [createIcon("slide"), "Slide"],
            "Add a slide after this one",
            (close) => this.createSlideMenu(close),
            "tool",
          ),
          createElement("span", { className: "separator" }),
          createElement(
            "button",
            {
              className: "tool",
              title: "Add text",
              onclick: () => void this.addToolbarObject("Text"),
            },
            [createIcon("text"), "Text"],
          ),
          createMenuButton(
            [createIcon("shapes"), "Shape"],
            "Add a shape or an image",
            (close) => this.createShapeMenu(close),
            "tool",
          ),
          createMenuButton(
            [createIcon("component"), "Component"],
            "Add a component from a library",
            (close) => this.createComponentMenu(close),
            "tool",
          ),
        ]),
        createElement("div", { className: "header-end" }, [
          this.sharedCodeButton,
          this.gridButton,
          createMenuButton(
            [createIcon("theme")],
            "Theme colors and fonts",
            () => [
              createThemeContents({
                getTheme: () => api.getTheme(),
                getPalette: () => this.getPaletteColors(),
                canEditLibraries: this.isEditingSharedCode,
                onChange: (group, value, text) => this.setThemeValue(group, value, text),
                onAsk:
                  this.agent === undefined
                    ? null
                    : () =>
                        this.startPrompt(
                          "Make a theme for this presentation, with colors and fonts in a Theme constant that slides use. The theme should ",
                        ),
              }),
            ],
            "icon-button",
          ),
          createMenuButton(
            [createIcon("images")],
            "Images",
            (close) => [
              createImagesContents(
                {
                  getImages: () => api.getImages(),
                  getUrl: (image) => this.getImageUrl(image),
                  onInsert: (image) => void this.insertLibraryImage(image),
                  onUpload: () => this.imageInput.click(),
                },
                close,
              ),
            ],
            "icon-button",
          ),
          createMenuButton(
            [createIcon("export")],
            "Export",
            (close) => createExportContents((kind) => void this.exportDeck(kind), close),
            "icon-button",
          ),
          createElement("span", { className: "separator" }),
          createMenuButton(
            [createIcon("view")],
            "View",
            (close) => this.createViewMenu(close),
            "icon-button",
          ),
          createElement(
            "button",
            {
              className: "present-button",
              title: "Present from this slide in a new tab",
              onclick: () => this.present(),
            },
            [createIcon("play"), "Present"],
          ),
          createElement("span", { className: "separator" }),
          this.undoButton,
          this.redoButton,
          createElement("span", { className: "separator" }),
          createElement(
            "button",
            {
              className: "icon-button",
              title: "Settings (⌘,)",
              ariaLabel: "Settings",
              onclick: () => void this.openSettings(),
            },
            [createIcon("settings")],
          ),
        ]),
      ]),
      createElement("div", { className: "columns" }, [
        this.slideList.element,
        createElement("div", { className: "center" }, [
          createElement("div", { className: "workspace" }, [
            this.workspace,
            this.zoomControls,
            this.composerSlot,
          ]),
          this.timeline.element,
          this.gridView.element,
        ]),
        this.aside,
      ]),
      this.message,
      this.note,
      this.goBox,
      this.imageInput,
      this.fontList,
      this.settingsDialog.element,
      this.shortcutsDialog.element,
    );
    this.aside.append(
      this.panelResizer,
      this.tabs,
      this.panel,
      this.conversations.element,
      this.codePanel.element,
    );
    this.composerSlot.append(this.composer.element);
    this.conversations.composerSlot.append(this.replyComposer.element);
    const savedTab = localStorage.getItem(PANEL_TAB_KEY) as PanelTab | null;
    this.showTab(savedTab !== null && PANEL_TABS.includes(savedTab) ? savedTab : "properties");
    this.showSettings();
    this.frame.src = document.body.dataset["presentation"] ?? "/";
    this.showMessage("Loading presentation…");
    void this.loadSettings().then(() => this.loadAgents());

    new ResizeObserver(() => this.layOut()).observe(this.workspace);
    new ResizeObserver(() => this.fitHeader()).observe(this.sharedCodeButton.parentElement!);
    this.overlay.addEventListener("pointerdown", (event) => this.onPointerDown(event));
    this.overlay.addEventListener("pointermove", (event) => this.onPointerMove(event));
    this.overlay.addEventListener("pointerup", () => this.finishDrag());
    this.overlay.addEventListener("pointercancel", () => this.cancelDrag());
    this.overlay.addEventListener("pointerleave", () => this.showHover(null));
    this.overlay.addEventListener("dblclick", (event) => this.onDoubleClick(event));
    this.overlay.addEventListener("contextmenu", (event) => this.showObjectMenu(event));
    this.workspace.addEventListener("dragover", (event) => event.preventDefault());
    this.workspace.addEventListener(
      "wheel",
      (event) => {
        // Pinching on a trackpad scrolls with the Control key held down
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          this.setZoom(this.zoom * Math.exp(-event.deltaY / 100));
        }
      },
      { passive: false },
    );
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
    this.titleElement.textContent = session.presentation.title;
    this.titleElement.title = `${session.presentation.title}: change the presentation’s title and background`;
    this.palette = null;
    this.updateFontList(session.presentation);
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
    this.gridView.update(session, slideIndex);
    this.showBuild(slideIndex, Math.min(this.position.buildIndex, buildCount));
    this.hideSnapshot(session);

    if (isCorrect && pendingEdit.partIndex !== undefined) {
      this.activePartIndex = pendingEdit.partIndex;
    }
    const { extraPaths } = this;
    if (isCorrect && pendingEdit.selection !== undefined) {
      this.selectPath(pendingEdit.selection);
    } else {
      this.restoreSelection(this.selection);
      // Objects can only stay selected if nothing's been added or removed next to them
      const parentPath = (path: ObjectPath) => path.childIndices.slice(0, -1).join();
      const { selection } = this;
      this.extraPaths =
        selection === null
          ? []
          : extraPaths.filter(
              (path) =>
                path.slideIndex === selection.path.slideIndex &&
                parentPath(path) === parentPath(selection.path) &&
                getObjectAtPath(session.presentation, path) !== null,
            );
      if (this.extraPaths.length > 0) {
        this.showSelection();
        void this.updatePanel();
      }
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

  /**
   * Types part of a command that goes to a slide, like in a presentation: `g`, then a slide's
   * number or shortcut, then Enter.
   */
  private typeGoCommand(key: string): void {
    const command = this.goCommand ?? "";
    if (key === "Escape") {
      this.goCommand = null;
    } else if (key === "Enter") {
      this.goCommand = null;
      const target = this.findGoTarget(command);
      if (target === null) {
        this.goBox.hidden = true;
        this.showNote(`There isn’t a slide numbered or with the shortcut “${command}”.`);
        return;
      }
      this.previousPosition = { ...this.position };
      this.goTo(target.slideIndex, target.buildIndex);
    } else if (key === "Backspace") {
      this.goCommand = command.slice(0, -1);
    } else if (key.length === 1 || this.goCommand === null) {
      this.goCommand = command + key;
    }
    this.goBox.hidden = this.goCommand === null;
    this.goBox.replaceChildren(
      "Go to ",
      createElement("kbd", {}, [this.goCommand || "…"]),
      createElement("small", {}, ["Enter to go"]),
    );
  }

  /** Finds where a command goes, the same as in a presentation. */
  private findGoTarget(command: string): { slideIndex: number; buildIndex: number } | null {
    const slides = this.session?.presentation.slides ?? [];
    const { slideIndex } = this.position;
    const fixed: Record<string, { slideIndex: number; buildIndex: number } | null> = {
      s: { slideIndex: 0, buildIndex: 0 },
      c: { slideIndex, buildIndex: 0 },
      e: { slideIndex: slides.length - 1, buildIndex: slides.at(-1)?.animations.length ?? 0 },
      b: this.previousPosition,
    };
    const hasShortcut = (shortcut: string | string[] | null | undefined) =>
      shortcut === command || (Array.isArray(shortcut) && shortcut.includes(command));
    for (const [index, slide] of slides.entries()) {
      if (hasShortcut(slide.shortcut)) {
        return { slideIndex: index, buildIndex: 0 };
      }
      const buildIndex = slide.animations.findIndex((build) =>
        [build].flat().some((animation) => hasShortcut(animation.shortcut)),
      );
      if (buildIndex !== -1) {
        return { slideIndex: index, buildIndex: buildIndex + 1 };
      }
    }
    if (command in fixed) {
      return fixed[command]!;
    }
    const number = /^\d+$/.test(command) ? Number(command) : 0;
    return number >= 1 && number <= slides.length
      ? { slideIndex: number - 1, buildIndex: 0 }
      : null;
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
    this.extraPaths = [];
    this.showSelection();
    void this.updatePanel();
  }

  /** Returns the other objects that are selected along with the main one. */
  private getExtraSelections(): Selection[] {
    const { selection, session } = this;
    if (selection === null || session === null) {
      return [];
    }
    return this.extraPaths.flatMap((path) => {
      const object = getObjectAtPath(session.presentation, path);
      return object === null || object === selection.object
        ? []
        : [{ object, parents: selection.parents, path, siblingCount: selection.siblingCount }];
    });
  }

  /** Every object that's selected, starting with the main one. */
  private getAllSelections(): Selection[] {
    return this.selection === null ? [] : [this.selection, ...this.getExtraSelections()];
  }

  /** Adds an object next to the selected one to the selection, or removes it if it's there. */
  private toggleExtra(object: SlideObject): void {
    const { selection, slide } = this;
    if (selection === null || slide === null) {
      return;
    }
    const path = getPathToObject(slide, this.position.slideIndex, [...selection.parents, object]);
    if (path === null) {
      return;
    }
    const id = path.childIndices.join();
    if (object === selection.object) {
      // The next one becomes the main one
      const [next, ...rest] = this.getExtraSelections();
      if (next !== undefined) {
        this.select(next.object, next.parents);
        this.extraPaths = rest.map(({ path: other }) => other);
      }
    } else if (this.extraPaths.some(({ childIndices }) => childIndices.join() === id)) {
      this.extraPaths = this.extraPaths.filter(({ childIndices }) => childIndices.join() !== id);
    } else {
      this.extraPaths = [...this.extraPaths, path];
      void this.loadInfos(object).then(() => this.loadTraces(object));
    }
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
      !this.isEditingSharedCode &&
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
      void this.editText(object);
    }
  }

  /** Lets a text object's text be changed on the slide, where it is. */
  private async editText(object: SlideObject): Promise<void> {
    const { session } = this;
    const drawing = this.getDrawing(object);
    const bounds = session?.hitTester.getBounds(object);
    const canvasRect = session?.renderer.state.canvas?.getBoundingClientRect();
    if (!session || !drawing || !bounds || !canvasRect || this.isBusy || this.isLocked()) {
      return;
    }
    await this.loadInfos(object);
    await this.loadTraces(object);
    const state = this.getCurrentState(object);
    const text = getPlainText(state["text"]);
    const focusPanel = () => {
      this.showTab("properties");
      const input = this.panel.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)");
      input?.focus();
      input?.select();
    };
    if (
      text === null ||
      this.getSource(object, "text").choice === null ||
      this.session !== session
    ) {
      focusPanel();
      return;
    }
    const { a, b } = drawing.transform;
    const scale = this.getCanvasScale() * Math.hypot(a, b);
    const color = state["color"];
    const fontSize = Number(state["fontSize"]) || 100;
    const editor = createElement("textarea", {
      className: "text-editor",
      value: text,
      spellcheck: true,
      ariaLabel: "Text",
    });
    const style = editor.style;
    style.left = `${canvasRect.left + bounds.x * this.getCanvasScale()}px`;
    style.top = `${canvasRect.top + bounds.y * this.getCanvasScale()}px`;
    style.minWidth = `${bounds.width * this.getCanvasScale() + 4}px`;
    style.minHeight = `${bounds.height * this.getCanvasScale()}px`;
    style.fontFamily = String(state["fontFamily"] ?? "sans-serif");
    style.fontSize = `${fontSize * scale}px`;
    style.fontWeight = String(state["fontWeight"] ?? 400);
    style.fontStyle = String(state["fontStyle"] ?? "normal");
    style.lineHeight = String(state["lineSpacing"] ?? 1.2);
    style.textAlign = String(state["alignment"] ?? "left");
    style.color = isColor(color) ? getHexString({ ...color, alpha: 1 }) : "black";
    this.preview(object, { opacity: 0 });
    this.overlay.append(editor);
    editor.focus();
    editor.select();
    let isDone = false;
    const finish = (shouldSave: boolean) => {
      if (isDone) {
        return;
      }
      isDone = true;
      const value = editor.value;
      editor.remove();
      this.clearPreview();
      if (shouldSave && value !== text) {
        void this.change({ text: getTextContent(value, state["text"]) }, INPUT_SETTINGS);
      }
    };
    editor.addEventListener("blur", () => finish(true));
    editor.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        finish(true);
      }
    });
  }

  private onKeyDown(event: KeyboardEvent): void {
    // Like in other apps, this works even while typing
    if ((event.metaKey || event.ctrlKey) && event.key === ",") {
      event.preventDefault();
      void this.openSettings();
      return;
    }
    if (isTyping(event.target)) {
      return;
    }
    const isInTimeline = (selector: string) =>
      event.target instanceof Element && event.target.closest(`.timeline ${selector}`) !== null;
    const hasModifier = event.metaKey || event.ctrlKey || event.altKey;
    if (this.goCommand !== null && !hasModifier) {
      event.preventDefault();
      this.typeGoCommand(event.key);
      return;
    }
    if (event.key === " ") {
      // Other buttons are pressed by this key. Like in a presentation, it goes to the next build.
      if (!(event.target instanceof HTMLButtonElement) || isInTimeline("ol")) {
        event.preventDefault();
        if (!this.finishNudge()) {
          this.step(1);
        }
      }
      return;
    }
    if (!hasModifier && this.onViewKey(event.key)) {
      event.preventDefault();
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
    } else if (event.key === "g" && !hasModifier) {
      this.typeGoCommand("");
    } else if (event.key === "`" && !hasModifier) {
      this.toggleGrid();
    } else if (event.key === "r" && !hasModifier) {
      this.play();
    } else if ((event.metaKey || event.ctrlKey) && ["c", "x"].includes(event.key.toLowerCase())) {
      if (this.selection !== null && !this.hasTextSelection()) {
        event.preventDefault();
        void this.copyObject(event.key.toLowerCase() === "x");
      }
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "v") {
      if (this.clip !== null) {
        event.preventDefault();
        void this.pasteObject();
      }
    } else if ((event.metaKey || event.ctrlKey) && ["=", "+", "-", "0"].includes(event.key)) {
      event.preventDefault();
      this.setZoom(
        event.key === "0" ? 1 : event.key === "-" ? this.zoom / ZOOM_STEP : this.zoom * ZOOM_STEP,
      );
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "g") {
      event.preventDefault();
      void (event.shiftKey ? this.ungroupSelection() : this.groupSelection());
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      this.selectAll();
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
      } else if (this.getExtraSelections().length > 0) {
        this.showNote("Remove these one at a time. Several objects can’t be removed at once yet.");
      } else if (this.selection !== null) {
        void this.removeObject();
      } else if (this.slideList.element.contains(document.activeElement)) {
        void this.removeSlide();
      }
    } else if (event.key === "Escape") {
      if (this.gridView.isOpen) {
        this.toggleGrid(false);
      } else if (this.isPointing) {
        this.setPointing(false);
      } else if (this.drag !== null) {
        this.cancelDrag();
      } else if (this.extraPaths.length > 0) {
        this.select(this.selection?.object ?? null, this.selection?.parents);
      } else {
        const parents = this.selection?.parents ?? [];
        this.select(parents.at(-1) ?? null, parents.slice(0, -1));
      }
    }
  }

  // Dragging

  private onPointerDown(event: PointerEvent): void {
    if (event.target instanceof HTMLTextAreaElement) {
      return;
    }
    if (this.finishNudge()) {
      return;
    }
    if (event.button !== 0 || this.session === null || this.isBusy) {
      return;
    }
    if (this.isPointing) {
      event.preventDefault();
      this.areaStart = this.getPoint(event);
      this.overlay.setPointerCapture(event.pointerId);
      return;
    }
    (document.activeElement as HTMLElement | null)?.blur();
    this.hideNote();
    this.stopPlaying();
    const point = this.getPoint(event);
    const handle = ((event.target as HTMLElement).dataset["handle"] ?? null) as Handle | null;
    const picked = handle === null ? this.pick(point) : this.selection;
    const isNextToSelection =
      picked !== null &&
      this.selection !== null &&
      picked.parents.length === this.selection.parents.length &&
      picked.parents.every((parent, index) => parent === this.selection!.parents[index]);
    const isSelected = this.getAllSelections().some(({ object }) => object === picked?.object);
    if (event.shiftKey && isNextToSelection && handle === null) {
      this.toggleExtra(picked.object);
      return;
    }
    if (picked?.object !== this.selection?.object && !(isSelected && handle === null)) {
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
    const extras = handle === null ? this.getExtraSelections() : [];
    const getProperties = (object: SlideObject, getters: Record<string, GetValue>) =>
      Object.entries(getters).flatMap(([key, getValue]) => {
        const { currentValue, holder, isNew } = this.getTarget(object, key);
        return typeof currentValue === "number"
          ? [{ object, key, props: holder.props, initialValue: currentValue, isNew, getValue }]
          : [];
      });
    const getters =
      handle === null
        ? this.getMovement(selection.object)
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
      properties: [
        ...getProperties(selection.object, getters),
        ...extras.flatMap(({ object }) => getProperties(object, this.getMovement(object))),
      ],
      extraBounds: extras.map(({ object }) => session.hitTester.getBounds(object)),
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

  /** Returns how an object's position changes when it's dragged. */
  private getMovement(object: SlideObject): Record<string, GetValue> {
    const current = this.getCurrentObject(object) as unknown as Record<string, unknown>;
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
    if (this.isPointing) {
      if (this.areaStart !== null) {
        this.area = {
          slideIndex: this.position.slideIndex,
          bounds: getBoundsBetween(this.areaStart, this.getPoint(event), session.presentation.size),
        };
        this.showArea();
      }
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
    const isSnapping = drag.handle === null && !(event.metaKey || event.ctrlKey);
    const boxes = [drag.startBounds, ...drag.extraBounds].filter((box) => box !== null);
    let guides: Guide[] = [];
    let gaps: Gap[] = [];
    if (isSnapping && boxes.length > 0) {
      drag.neighbors ??= this.getNeighborBounds();
      drag.snapTargets ??= getSnapTargets(drag.neighbors, this.session!.renderer.state.canvas!);
      const left = Math.min(...boxes.map((box) => box.x));
      const top = Math.min(...boxes.map((box) => box.y));
      const moving = {
        x: left + x / scale,
        y: top + y / scale,
        width: Math.max(...boxes.map((box) => box.x + box.width)) - left,
        height: Math.max(...boxes.map((box) => box.y + box.height)) - top,
      };
      const snapped = snap(moving, drag.snapTargets, SNAP_DISTANCE / scale);
      const isLocked = (axis: "x" | "y") => event.shiftKey && (axis === "x" ? x === 0 : y === 0);
      x += isLocked("x") ? 0 : snapped.x * scale;
      y += isLocked("y") ? 0 : snapped.y * scale;
      guides = snapped.guides.filter(({ axis }) => !isLocked(axis === "x" ? "x" : "y"));
      gaps = getGaps({ ...moving, x: left + x / scale, y: top + y / scale }, drag.neighbors);
    }
    const objectMovement = drag.toObject.transformPoint({ x: x / scale, y: y / scale });
    this.moveDrag(drag, objectMovement, event.shiftKey);
    this.showGuides(this.drag === null ? [] : guides);
    this.showGaps(this.drag === null ? [] : gaps);
  }

  /** Returns where the objects are that ones that are being dragged could line up with. */
  private getNeighborBounds(): Bounds[] {
    const { session, selection, slide } = this;
    const canvas = session?.renderer.state.canvas;
    if (!session || !selection || !slide || !canvas) {
      return [];
    }
    const selected = new Set(this.getAllSelections().map(({ object }) => object));
    const parent = selection.parents.at(-1);
    const others = (parent === undefined ? slide.objects : getChildren(parent)).filter(
      (object) => !selected.has(object),
    );
    return others.flatMap((object) => {
      const drawing = session.runtime.drawings.get(object);
      const box = drawing && isVisible(drawing) ? session.hitTester.getBounds(object) : null;
      // Something as big as the slide only lines up with its edges, which are there already
      return box === null || (box.width >= canvas.width && box.height >= canvas.height)
        ? []
        : [box];
    });
  }

  private readonly guideElements: HTMLElement[] = [];
  private readonly gapElements: HTMLElement[] = [];

  /** Shows how far something that's being dragged is from what's next to it. */
  private showGaps(gaps: Gap[]): void {
    while (this.gapElements.length < gaps.length) {
      const element = createElement("div", { className: "gap" }, [createElement("span")]);
      this.overlay.append(element);
      this.gapElements.push(element);
    }
    const canvasRect = this.session?.renderer.state.canvas?.getBoundingClientRect();
    const scale = this.getCanvasScale();
    this.gapElements.forEach((element, index) => {
      const gap = gaps[index];
      element.hidden = gap === undefined || canvasRect === undefined;
      if (gap === undefined || canvasRect === undefined) {
        return;
      }
      const isHorizontal = gap.axis === "x";
      const start = gap.start * scale;
      const length = (gap.end - gap.start) * scale;
      const across = gap.position * scale;
      element.classList.toggle("horizontal", isHorizontal);
      element.style.left = `${canvasRect.left + (isHorizontal ? start : across)}px`;
      element.style.top = `${canvasRect.top + (isHorizontal ? across : start)}px`;
      element.style.width = isHorizontal ? `${length}px` : "";
      element.style.height = isHorizontal ? "" : `${length}px`;
      element.firstElementChild!.textContent = String(Math.round(gap.end - gap.start));
    });
  }

  private showGuides(guides: Guide[]): void {
    while (this.guideElements.length < guides.length) {
      const element = createElement("div", { className: "guide" });
      this.overlay.append(element);
      this.guideElements.push(element);
    }
    const canvasRect = this.session?.renderer.state.canvas?.getBoundingClientRect();
    const scale = this.getCanvasScale();
    this.guideElements.forEach((element, index) => {
      const guide = guides[index];
      element.hidden = guide === undefined || canvasRect === undefined;
      if (guide === undefined || canvasRect === undefined) {
        return;
      }
      const isVertical = guide.axis === "x";
      const along = guide.position * scale;
      const start = guide.start * scale;
      const length = (guide.end - guide.start) * scale;
      element.classList.toggle("vertical", isVertical);
      element.style.left = `${canvasRect.left + (isVertical ? along : start)}px`;
      element.style.top = `${canvasRect.top + (isVertical ? start : along)}px`;
      element.style.width = isVertical ? "" : `${length}px`;
      element.style.height = isVertical ? `${length}px` : "";
    });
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
    const move = (bounds: Bounds | null) =>
      bounds && { ...bounds, x: bounds.x + movement.x, y: bounds.y + movement.y };
    this.showOutline(this.outline, move(drag.startBounds));
    drag.extraBounds.forEach((bounds, index) => {
      const outline = this.extraOutlines[index];
      if (outline !== undefined) {
        this.showOutline(outline, move(bounds));
      }
    });
  }

  /** Keeps an object from being dragged in directions that can't be saved. */
  private removeLockedProperties(drag: Drag): boolean {
    const object = this.selection!.object;
    if (drag.properties.length === 0) {
      this.showNote("This object doesn’t have a position, so it can’t be dragged.");
      return false;
    }
    if (drag.properties.some((property) => !this.traces.has(property.object))) {
      // How the object gets its position is still loading, so is checked once it's dropped
      return true;
    }
    const sources = drag.properties.map(({ key, object: owner }) => this.getSource(owner, key));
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
    if (this.isPointing) {
      if (this.areaStart !== null) {
        this.areaStart = null;
        const bounds = this.area?.bounds;
        // A click instead of a drag points to nothing
        this.setArea(bounds && bounds.width > 8 && bounds.height > 8 ? this.area : null);
        this.setPointing(false);
        this.pointingComposer.focus();
      }
      return;
    }
    const { drag } = this;
    this.showGuides([]);
    this.showGaps([]);
    if (drag?.hasMoved !== true) {
      this.drag = null;
      return;
    }

    const values = drag.properties
      .map(({ key, object, props }) => ({ object, key, value: props[key] as number }))
      .filter(
        ({ value }, index) =>
          Math.abs(value - drag.properties[index]!.initialValue) > drag.settings.tolerance,
      );
    this.cancelDrag();
    const selections = this.getAllSelections();
    const changes = selections.map((selection) => ({
      selection,
      values: Object.fromEntries(
        values
          .filter(({ object }) => object === selection.object)
          .map(({ key, value }) => [key, value]),
      ),
    }));
    if (changes.filter(({ values: other }) => Object.keys(other).length > 0).length > 1) {
      void this.changeMany(changes, drag.settings);
    } else {
      void this.change(changes[0]?.values ?? {}, drag.settings);
    }
  }

  /** Puts everything back to how it is in the code. */
  private cancelDrag(): void {
    const { drag } = this;
    this.drag = null;
    this.showGuides([]);
    this.showGaps([]);
    window.clearTimeout(this.nudgeTimeout ?? undefined);
    this.nudgeTimeout = null;
    if (drag?.hasMoved) {
      drag.properties.forEach(restoreProperty);
      this.session?.hitTester.reset();
      this.redraw();
      this.showOutline(this.outline, drag.startBounds);
      this.showExtraOutlines();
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

  /** Changes several objects at once, as one edit that's undone all together. */
  private async changeMany(
    entries: { selection: Selection; values: Record<string, unknown> }[],
    settings: EditSettings,
  ): Promise<void> {
    const { session } = this;
    const items = entries.filter(({ values }) => Object.keys(values).length > 0);
    if (session === null || items.length === 0 || this.isBusy || this.isLocked()) {
      return;
    }
    this.isBusy = true;
    this.clearPreview();
    this.previewChanges = items.flatMap(({ selection, values }) =>
      Object.entries(values).map(([key, value]) => {
        const { currentValue, holder, isNew } = this.getTarget(selection.object, key);
        return { key, props: holder.props, value, initialValue: currentValue, isNew };
      }),
    );
    this.applyPreview();
    this.refresh();
    const cancel = (note: string | null) => {
      this.isBusy = false;
      this.clearPreview();
      void this.updatePanel();
      if (note !== null) {
        this.showNote(note);
      }
    };

    const plans: { selection: Selection; plan: NonNullable<ReturnType<typeof planEdit>> }[] = [];
    try {
      const objects = items.map(({ selection }) => selection.object);
      await this.loadInfos(...objects);
      for (const object of objects) {
        await this.loadTraces(object);
      }
      if (this.session !== session) {
        return;
      }
      this.removePreview();
      for (const { selection, values } of items) {
        const targets = Object.entries(values).map(([key, value]): Target => ({
          key,
          value,
          currentValue: this.getTarget(selection.object, key).currentValue,
          source: this.getSource(selection.object, key),
        }));
        const plan = planEdit(session.runtime, targets, settings);
        if (plan === null) {
          this.applyPreview();
          cancel(`${this.getLabel(selection.object)} can’t be changed here, so nothing was.`);
          return;
        }
        plans.push({ selection, plan });
      }
      this.applyPreview();
    } catch (error) {
      if (this.session === session) {
        cancel(error instanceof Error ? error.message : String(error));
      }
      return;
    }

    // Each object's own code changes, rather than anything that they share
    const edits = plans.map(
      ({ plan }) =>
        [plan.edit, plan.alternative].find((option) => option?.subject === "") ?? plan.edit,
    );
    const changes = edits.flatMap(({ changes: edit }) => edit);
    const ranges = changes.flatMap((change) =>
      change.type === "replace" ? [`${change.module}:${change.start}`] : [],
    );
    if (new Set(ranges).size < ranges.length) {
      cancel(
        "These objects get their positions from the same code, so they can’t be changed separately.",
      );
      return;
    }
    const { buildIndex } = this.position;
    this.isBusy = false;
    await this.send(() => api.edit(changes), {
      isCorrect: ({ presentation }) =>
        plans.every(({ selection }, index) => {
          const slide = presentation.slides[selection.path.slideIndex];
          const object = getObjectAtPath(presentation, selection.path);
          return (
            slide !== undefined &&
            object !== null &&
            Object.entries(edits[index]!.expected).every(([key, value]) =>
              areEqual(getHolder(slide, buildIndex, object, key).props[key], value, 0.01),
            )
          );
        }),
      onFinish: () => {},
    });
  }

  /** Lines up the selected objects with each other, by their edges or centers. */
  private async align(
    edge: "left" | "center" | "right" | "top" | "middle" | "bottom",
  ): Promise<void> {
    const selections = this.getAllSelections();
    const hitTester = this.session?.hitTester;
    const bounds = selections.map(({ object }) => hitTester?.getBounds(object) ?? null);
    if (bounds.includes(null) || selections.length < 2) {
      return;
    }
    const boxes = bounds as Bounds[];
    const isX = ["left", "center", "right"].includes(edge);
    const getPosition = (box: Bounds) => {
      const [start, size] = isX ? [box.x, box.width] : [box.y, box.height];
      return ["left", "top"].includes(edge)
        ? start
        : ["right", "bottom"].includes(edge)
          ? start + size
          : start + size / 2;
    };
    const positions = boxes.map(getPosition);
    const target = ["left", "top"].includes(edge)
      ? Math.min(...positions)
      : ["right", "bottom"].includes(edge)
        ? Math.max(...positions)
        : (Math.min(...boxes.map((box) => (isX ? box.x : box.y))) +
            Math.max(...boxes.map((box) => (isX ? box.x + box.width : box.y + box.height)))) /
          2;
    await this.moveSelections(
      selections.map((_, index) => {
        const distance = target - positions[index]!;
        return isX ? { x: distance, y: 0 } : { x: 0, y: distance };
      }),
    );
  }

  /** Spaces the selected objects out evenly, between the ones at either end. */
  private async distribute(axis: "x" | "y"): Promise<void> {
    const selections = this.getAllSelections();
    const hitTester = this.session?.hitTester;
    const bounds = selections.map(({ object }) => hitTester?.getBounds(object) ?? null);
    if (bounds.includes(null) || selections.length < 3) {
      return;
    }
    const boxes = (bounds as Bounds[]).map((box, index) => ({
      index,
      start: axis === "x" ? box.x : box.y,
      size: axis === "x" ? box.width : box.height,
    }));
    const sorted = boxes.toSorted((a, b) => a.start + a.size / 2 - (b.start + b.size / 2));
    const first = sorted[0]!;
    const last = sorted.at(-1)!;
    const totalSize = sorted.reduce((sum, { size }) => sum + size, 0);
    const gap = (last.start + last.size - first.start - totalSize) / (sorted.length - 1);
    const movements = boxes.map(() => ({ x: 0, y: 0 }));
    let position = first.start;
    for (const { index, size, start } of sorted) {
      movements[index]![axis] = position - start;
      position += size + gap;
    }
    await this.moveSelections(movements);
  }

  /** Moves each selected object by an amount on the canvas. */
  private async moveSelections(movements: Point[]): Promise<void> {
    const entries = this.getAllSelections().map((selection, index) => {
      const transform = this.getDrawing(selection.object)?.transform;
      const movement = movements[index]!;
      if (transform === undefined || Math.hypot(movement.x, movement.y) < 0.5) {
        return { selection, values: {} };
      }
      const { a, b, c, d } = transform;
      const { x, y } = new DOMMatrix([a, b, c, d, 0, 0]).inverse().transformPoint(movement);
      const values = Object.fromEntries(
        Object.entries(this.getMovement(selection.object)).map(([key, getValue]) => [
          key,
          getValue(x, y, false),
        ]),
      );
      return { selection, values };
    });
    const changed = entries.filter(({ values }) => Object.keys(values).length > 0);
    if (changed.length === 0) {
      this.showNote("They’re already lined up.");
    } else if (changed.length === 1 && changed[0]!.selection === this.selection) {
      await this.change(changed[0]!.values, DRAG_SETTINGS);
    } else {
      await this.changeMany(entries, DRAG_SETTINGS);
    }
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
      return [
        createElement("div", { className: "empty-state" }, [
          createIcon("component"),
          createElement("p", {}, ["This presentation has no reusable components yet."]),
          createElement("small", {}, [
            "Presentations can define functions that generate visuals shared in multiple places.",
          ]),
          this.agent !== undefined &&
            createElement(
              "button",
              {
                onclick: () => {
                  close();
                  this.startPrompt("Make a reusable component for ");
                },
              },
              ["Ask for a component"],
            ),
        ]),
      ];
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
  private async insertObject(
    send: (slide: SiteId) => Promise<HistoryState>,
    afterInsert?: () => void,
  ): Promise<void> {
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
        afterInsert?.();
      },
    });
  }

  /**
   * Returns the calls in the presentation's own code that create a slide, or the presentation
   * itself, innermost first.
   */
  private async loadSlideCalls(slide: Slide | Presentation): Promise<SiteInfo[]> {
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

  /** Puts the selected objects in a group, where the frontmost of them was. */
  private async groupSelection(): Promise<void> {
    const selections = this.getAllSelections();
    if (selections.length < 2) {
      this.showNote("Shift-click to select more objects, then group them.");
      return;
    }
    const founds = selections.map((selection) => this.findSelectedItem(selection));
    if (founds.some((found) => found === null)) {
      this.showNote(
        "Some of these are part of a component or a library, so they can’t be grouped here.",
      );
      return;
    }
    if (founds.some((found) => found!.count > 1 || found!.listCount > 1)) {
      this.showNote(
        "Some of these are made by the same code, like in a loop, so they can’t be grouped yet.",
      );
      return;
    }
    const { path, siblingCount } = selections[0]!;
    const indices = selections.map(({ path: { childIndices } }) => childIndices.at(-1)!);
    const groupIndex = Math.max(...indices) - (selections.length - 1);
    await this.send(() => api.groupItems({ items: founds.map((found) => found!.item) }), {
      isCorrect: ({ presentation }) =>
        getSiblingsAtPath(presentation, path).length === siblingCount - selections.length + 1,
      selection: { ...path, childIndices: [...path.childIndices.slice(0, -1), groupIndex] },
      onFinish: () => {},
    });
  }

  /** Puts what's in the selected group in its place. */
  private async ungroupSelection(): Promise<void> {
    const { selection } = this;
    if (selection === null || selection.object.objectType !== "Group") {
      this.showNote("Select a group to ungroup it.");
      return;
    }
    const found = this.findSelectedItem(selection);
    if (found === null || found.count > 1 || found.listCount > 1) {
      this.showNote(
        "This group is made by a component, a library, or a loop, so it can’t be ungrouped here.",
      );
      return;
    }
    const { object, path, siblingCount } = selection;
    const animationCount = this.slide!.animations.flat().filter(
      (animation) => "object" in animation && animation.object === object,
    ).length;
    let options: Awaited<ReturnType<typeof api.getGroupOptions>>;
    try {
      options = await api.getGroupOptions(found.item);
    } catch (error) {
      this.showNote((error as Error).message);
      return;
    }
    // Both of these are lost, so they're asked about together
    const animations = animationCount === 1 ? "animation" : `${animationCount} animations`;
    const optionNames = formatList(options.names.map((name) => `“${name}”`));
    const sentences = [
      options.hasOptions &&
        `Ungrouping removes the group’s ${options.names.length === 0 ? "options" : optionNames}, so what’s in it may move.`,
      animationCount > 0 &&
        (options.hasOptions
          ? `It also removes the group’s ${animations}.`
          : `Ungrouping removes the group’s ${animations}.`),
    ].filter((sentence) => sentence !== false);
    const isSure =
      sentences.length === 0 ||
      (await confirmAction({
        title: options.hasOptions
          ? "Ungroup and reset the group?"
          : "Ungroup and remove its animations?",
        message: `${sentences.join(" ")} What was in the group keeps its own options and animations.`,
        action: "Ungroup",
        isDestructive: true,
      }));
    if (!isSure) {
      return;
    }
    const childCount = (object as Group).objects.length;
    await this.send(() => api.ungroupItem(found.item), {
      isCorrect: ({ presentation }) =>
        getSiblingsAtPath(presentation, path).length === siblingCount - 1 + childCount,
      selection: null,
      onFinish: () => {},
    });
  }

  /** Shows the name of the variable that the object is kept in, to rename it, if it has one. */
  private createNameField(found: FoundItem | null): HTMLElement {
    const field = createElement("label", { className: "name-field", hidden: true });
    if (found === null || found.count > 1 || found.listCount > 1) {
      return field;
    }
    void api.getItemName(found.item).then(
      ({ name }) => {
        if (name === null || !field.isConnected) {
          return;
        }
        const input = createElement("input", {
          value: name,
          spellcheck: false,
          autocomplete: "off",
          title: "The name of this object’s variable, which changes everywhere in its file",
          onchange: () => void this.renameObject(found.item, input.value.trim()),
          onkeydown: (event) => {
            if (event.key === "Enter") {
              input.blur();
            } else if (event.key === "Escape") {
              input.value = name;
              input.blur();
            }
          },
        });
        field.replaceChildren(createElement("span", {}, ["Name"]), input);
        field.hidden = false;
      },
      () => {},
    );
    return field;
  }

  private async renameObject(item: ListItem, name: string): Promise<void> {
    const path = this.selection?.path ?? null;
    await this.send(() => api.renameItem(item, name), {
      isCorrect: () => true,
      selection: path,
      onFinish: () => {},
    });
  }

  private hasTextSelection(): boolean {
    return (window.getSelection()?.toString() ?? "") !== "";
  }

  /** Copies the selected object's code, so that it can be pasted on any slide. */
  private async copyObject(isCutting: boolean): Promise<void> {
    const { selection } = this;
    const found = selection && this.findSelectedItem(selection);
    if (!selection || found === null) {
      this.showNote("This is part of a component or a library, so it can’t be copied here.");
      return;
    }
    if (found.count > 1) {
      this.showNote(
        `The same code creates ${found.count} objects, so this can’t be copied on its own.`,
      );
      return;
    }
    try {
      const clip = await api.copyObject(found.item);
      this.clip = { clip, slideIndex: this.position.slideIndex };
      // Pasting in a code editor gives the code
      void navigator.clipboard?.writeText(clip.text).catch(() => {});
      if (isCutting) {
        await this.removeObject();
      } else {
        this.showNote(`Copied ${this.getLabel(selection.object)}. Paste it on any slide.`);
      }
    } catch (error) {
      this.showNote(error instanceof Error ? error.message : String(error));
    }
  }

  private async pasteObject(): Promise<void> {
    const { clip } = this;
    if (clip === null) {
      return;
    }
    const isSameSlide = clip.slideIndex === this.position.slideIndex;
    await this.insertObject(
      (slide) => api.pasteObject({ slide, clip: clip.clip }),
      () => {
        // A copy on the same slide would otherwise be on top of the original
        if (isSameSlide) {
          void this.offsetSelection();
        }
      },
    );
  }

  /** Selects all of the slide's own objects, or all of the objects next to the selected one. */
  /** Shows what can be done to what's under the pointer, selecting it if it isn't already. */
  private showObjectMenu(event: MouseEvent): void {
    event.preventDefault();
    if (this.session === null || this.isBusy || this.isPointing) {
      return;
    }
    const picked = this.pick(this.getPoint(event));
    const isSelected = this.getAllSelections().some(({ object }) => object === picked?.object);
    if (!isSelected) {
      this.select(picked?.object ?? null, picked?.parents);
    }
    const selections = this.getAllSelections();
    const { selection } = this;
    const ask: ContextMenuItem[] =
      this.agent === undefined
        ? []
        : [
            "separator",
            { label: "Ask for a change…", shortcut: "/", onChoose: () => this.startPrompt("") },
          ];
    if (selection === null) {
      showContextMenu(event, [
        { label: "Paste", shortcut: "⌘V", onChoose: () => void this.pasteObject() },
        { label: "Select all", shortcut: "⌘A", onChoose: () => this.selectAll() },
        ...ask,
      ]);
      return;
    }
    const found = this.findSelectedItem(selection);
    const canEdit = found !== null;
    const isGroup = selections.length === 1 && selection.object.objectType === "Group";
    const siblings = this.getSiblings(selection.parents);
    const canMoveTo = (index: number) =>
      found !== null &&
      selections.length === 1 &&
      findItem(this.session!.runtime, siblings, index)?.item.list === found.item.list;
    showContextMenu(event, [
      {
        label: "Cut",
        shortcut: "⌘X",
        onChoose: () => void this.copyObject(true),
        isEnabled: canEdit,
      },
      { label: "Copy", shortcut: "⌘C", onChoose: () => void this.copyObject(false) },
      { label: "Paste", shortcut: "⌘V", onChoose: () => void this.pasteObject() },
      {
        label: "Duplicate",
        shortcut: "⌘D",
        onChoose: () => void this.duplicateObject(),
        isEnabled: canEdit && selections.length === 1,
      },
      "separator",
      selections.length > 1
        ? { label: "Group", shortcut: "⌘G", onChoose: () => void this.groupSelection() }
        : {
            label: "Ungroup",
            shortcut: "⇧⌘G",
            onChoose: () => void this.ungroupSelection(),
            isEnabled: isGroup && canEdit,
          },
      {
        label: "Bring forward",
        onChoose: () => void this.reorderObject(1),
        isEnabled: found !== null && canMoveTo(found.startIndex + found.count),
      },
      {
        label: "Send backward",
        onChoose: () => void this.reorderObject(-1),
        isEnabled: found !== null && canMoveTo(found.startIndex - 1),
      },
      {
        label: "Rename…",
        onChoose: () => this.focusNameField(),
        isEnabled: canEdit && selections.length === 1,
      },
      ...ask,
      "separator",
      {
        label: "Remove",
        shortcut: "⌫",
        onChoose: () => void this.removeObject(),
        isEnabled: canEdit && selections.length === 1,
        isDestructive: true,
      },
    ]);
  }

  /** Shows what can be done to a slide in the list. */
  private showSlideMenu(index: number, event: MouseEvent): void {
    event.preventDefault();
    if (index !== this.position.slideIndex) {
      this.goTo(index, 0);
    }
    const canEdit = this.findSlideItem(index) !== null;
    showContextMenu(event, [
      {
        label: "Duplicate slide",
        shortcut: "⌘D",
        onChoose: () => void this.duplicateSlide(),
        isEnabled: canEdit,
      },
      { label: "Present from here", onChoose: () => this.present() },
      "separator",
      {
        label: "Remove slide",
        onChoose: () => void this.removeSlide(),
        isEnabled: canEdit,
        isDestructive: true,
      },
    ]);
  }

  /** Goes to the selected object's name, to change it. */
  private focusNameField(): void {
    this.showTab("properties", true);
    const focus = (tries: number) => {
      const input = this.panel.querySelector<HTMLInputElement>(".name-field:not([hidden]) input");
      if (input !== null) {
        input.focus();
        input.select();
      } else if (tries > 0) {
        window.setTimeout(() => focus(tries - 1), 100);
      } else {
        this.showNote(
          "This object isn’t kept in a variable of its own, so it doesn’t have a name.",
        );
      }
    };
    focus(10);
  }

  private selectAll(): void {
    const { session, slide } = this;
    if (session === null || slide === null) {
      return;
    }
    const parents = this.selection?.parents ?? [];
    const objects = (parents.length === 0 ? slide.objects : getChildren(parents.at(-1)!)).filter(
      (object) => !this.isBackground(object) && session.hitTester.getBounds(object) !== null,
    );
    const [first, ...rest] = objects;
    if (first === undefined) {
      return;
    }
    this.select(first, parents);
    this.extraPaths = rest.flatMap(
      (object) => getPathToObject(slide, this.position.slideIndex, [...parents, object]) ?? [],
    );
    void this.loadInfos(...rest);
    this.showSelection();
    void this.updatePanel();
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
      this.showNote("The code for the list of slides cannot be edited visually.");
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
    const source = getPropertySource(runtime, trace, holder, key, this.isEditingSharedCode);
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
      this.createTitle(`${name} in build ${buildIndex}`, [
        [
          "trash",
          part !== null && part.count > 1 ? `Remove all ${part.count}` : "Remove this animation",
          () => this.removeAnimation(partIndex),
          canRemove,
        ],
      ]),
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
      const select = createEasingPicker(
        EASING_CHOICES,
        member,
        (chosen) =>
          void this.setAnimationOption(
            partIndex,
            "easing",
            `Easing.${chosen}`,
            ["Easing"],
            (changed) => changed.type === "Animate" && getEasingMember(changed.easing) === chosen,
          ),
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
    const { appearance, panelWidth, showPanel, showSlides, showTimeline, timelineHeight } =
      this.settings;
    document.documentElement.style.colorScheme =
      appearance === "system" ? "light dark" : appearance;
    this.codePanel.setVimKeys(this.settings.vimKeys);
    this.timeline.setLayout({ isVisible: showTimeline, height: timelineHeight });
    this.slideList.element.hidden = !showSlides;
    this.aside.hidden = !showPanel;
    this.aside.style.width = `${this.limitPanelWidth(panelWidth)}px`;
    this.updateComposer();
    if (showPanel && this.panelTab === "code") {
      void this.updatePanel();
    }
  }

  private limitPanelWidth(width: number): number {
    return Math.round(
      Math.max(MIN_PANEL_WIDTH, Math.min(width, window.innerWidth * MAX_PANEL_PROPORTION)),
    );
  }

  /** Resizes the panel next to the slide as its edge is dragged. */
  private startResizingPanel(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = this.aside.getBoundingClientRect().width;
    let width = startWidth;
    this.panelResizer.setPointerCapture(event.pointerId);
    document.body.classList.add("resizing-panel");
    const onMove = (moveEvent: PointerEvent) => {
      width = this.limitPanelWidth(startWidth + startX - moveEvent.clientX);
      this.aside.style.width = `${width}px`;
    };
    const onUp = () => {
      this.panelResizer.removeEventListener("pointermove", onMove);
      this.panelResizer.removeEventListener("pointerup", onUp);
      this.panelResizer.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("resizing-panel");
      void this.saveSettings({ panelWidth: width });
    };
    this.panelResizer.addEventListener("pointermove", onMove);
    this.panelResizer.addEventListener("pointerup", onUp);
    this.panelResizer.addEventListener("pointercancel", onUp);
  }

  /** Does what a key without modifiers does to what's shown, if it does anything. */
  private onViewKey(key: string): boolean {
    const tabKeys: Record<string, PanelTab> = { "1": "code", "2": "properties", "3": "prompts" };
    if (key in tabKeys) {
      this.toggleTab(tabKeys[key]!);
    } else if (key === "[") {
      void this.saveSettings({ showSlides: !this.settings.showSlides });
    } else if (key === "]") {
      void this.saveSettings({ showPanel: !this.settings.showPanel });
    } else if (key === "a") {
      void this.saveSettings({ showTimeline: !this.settings.showTimeline });
    } else if (key === "p") {
      this.toggleComposer();
    } else if (key === "/") {
      this.toggleComposer(true);
    } else if (key === "?") {
      this.shortcutsDialog.open();
    } else {
      return false;
    }
    return true;
  }

  /** Shows the presentation's own options, which are below the current slide's. */
  private showPresentationOptions(): void {
    if (this.selection !== null) {
      this.select(null);
    }
    this.showTab("properties", true);
    const scroll = () =>
      [...this.panel.querySelectorAll("h3")]
        .find(({ textContent }) => textContent === "Presentation options")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    // The panel could still be updating
    window.setTimeout(scroll, 300);
  }

  /** Starts a new conversation's message, for the person to finish. */
  private startPrompt(text: string): void {
    document
      .querySelectorAll<HTMLElement>(".menu:popover-open")
      .forEach((menu) => menu.hidePopover());
    this.toggleComposer(true);
    this.composer.setText(text);
  }

  /** Shows the box to start a conversation and types in it, or hides it. */
  private toggleComposer(isShown = !this.settings.showComposer): void {
    if (this.agent === undefined) {
      this.showNote(
        this.agentProblem,
        createElement("button", { onclick: () => void this.openSettings() }, ["Settings"]),
      );
      return;
    }
    // The box can only be focused once it's showing
    const shown =
      isShown !== this.settings.showComposer
        ? this.saveSettings({ showComposer: isShown })
        : Promise.resolve();
    if (isShown) {
      void shown.then(() => this.composer.focus());
    }
  }

  private createShapeMenu(close: () => void): Child[] {
    const choose = (onChoose: () => void) => () => {
      close();
      onChoose();
    };
    const shapes: [name: string, icon: IconName, onChoose: () => void][] = [
      ...TOOLBAR_COMPONENTS.filter((name) => name !== "Text").map(
        (name): [string, IconName, () => void] => [
          name,
          name.toLowerCase() as IconName,
          () => void this.addToolbarObject(name),
        ],
      ),
      ["Image", "image", () => this.imageInput.click()],
    ];
    return [
      createElement(
        "div",
        { className: "shape-menu" },
        shapes.map(([name, icon, onChoose]) =>
          createElement("button", { onclick: choose(onChoose) }, [
            createIcon(icon),
            createElement("span", {}, [name]),
          ]),
        ),
      ),
    ];
  }

  private createViewMenu(close: () => void): Child[] {
    const { showPanel, showSlides, showTimeline } = this.settings;
    const item = (
      label: string,
      key: string,
      isChecked: boolean | null,
      icon: IconName,
      onChoose: () => void,
      isEnabled = true,
    ) =>
      createElement(
        "button",
        {
          className: "view-item",
          disabled: !isEnabled,
          title: isEnabled ? "" : this.agentProblem,
          role: isChecked === null ? "menuitem" : "menuitemcheckbox",
          ariaChecked: isChecked === null ? null : String(isChecked),
          onclick: () => {
            close();
            onChoose();
          },
        },
        [createIcon(icon), createElement("span", {}, [label]), createElement("kbd", {}, [key])],
      );
    const isTab = (tab: PanelTab) => showPanel && this.panelTab === tab;
    return [
      createElement("div", { className: "view-menu", role: "menu" }, [
        item("Slides", "[", showSlides, "sidebarLeft", () => this.onViewKey("[")),
        item("Animations", "A", showTimeline, "panelBottom", () => this.onViewKey("a")),
        item(
          "Prompt box",
          "P",
          this.isComposerShown,
          "chat",
          () => this.toggleComposer(),
          this.agent !== undefined,
        ),
        item("Side panel", "]", showPanel, "sidebarRight", () => this.onViewKey("]")),
        createElement("hr"),
        item("Code", "1", isTab("code"), "code", () => this.toggleTab("code")),
        item("Properties", "2", isTab("properties"), "properties", () =>
          this.toggleTab("properties"),
        ),
        item("Prompts", "3", isTab("prompts"), "history", () => this.toggleTab("prompts")),
        createElement("hr"),
        item("All slides", "`", this.gridView.isOpen, "grid", () => this.toggleGrid()),
        item("Keyboard shortcuts", "?", null, "keyboard", () => this.shortcutsDialog.open()),
      ]),
    ];
  }

  private async openSettings(): Promise<void> {
    // The files could have been changed by hand
    await this.loadSettings();
    this.settingsDialog.open();
    // An agent could have been installed or signed in to since
    void this.loadAgents();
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

  private async saveAgentSettings(
    changes: Partial<AgentSettings>,
    agent: string | undefined,
  ): Promise<void> {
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
    this.updateComposer();
    this.settingsDialog.update();
    if (this.agents.length > 0) {
      try {
        this.conversations.restore(await api.getConversations(), this.agents);
      } catch (error) {
        console.warn(error);
      }
    }
  }

  private saveConversation(conversation: Conversation): void {
    this.conversations.change(conversation, () =>
      forgetOldChanges(conversation, this.settings.keepChanges),
    );
    api
      .saveConversation({ conversation: getSavedConversation(conversation) })
      .catch((error: unknown) => console.warn(error));
  }

  /** Returns a small picture of how a slide ends up, as a data URL. */
  private getThumbnail(slideIndex: number): string | null {
    const { session } = this;
    const buildIndex = session?.presentation.slides[slideIndex]?.animations.length ?? 0;
    const canvas = session?.renderer.state.canvas;
    if (!session || !canvas) {
      return null;
    }
    const { size } = session.presentation;
    try {
      const resolution = THUMBNAIL_WIDTH / size.width;
      // Canvases can only use fonts from their own page, so this draws in the presentation's first
      const source = canvas.ownerDocument.createElement("canvas");
      session.renderer.renderCanvas(
        source,
        slideIndex,
        buildIndex,
        null,
        session.renderer.props.scale,
        resolution,
      );
      const copy = createElement("canvas", {
        width: Math.round(size.width * resolution),
        height: Math.round(size.height * resolution),
      });
      copy.getContext("2d")?.drawImage(source, 0, 0, copy.width, copy.height);
      return copy.toDataURL("image/webp", 0.8);
    } catch {
      return null;
    }
  }

  /** The agent to start conversations with, if one is chosen and can be used. */
  private get agent(): AgentInfo | undefined {
    const agent = this.agents.find(({ id }) => id === this.settings.agent);
    return agent?.problem === null ? agent : undefined;
  }

  /** Why no agent can be used, if none can. */
  private get agentProblem(): string {
    const agent = this.agents.find(({ id }) => id === this.settings.agent);
    return agent?.problem ?? "Choose an AI agent in the settings to ask for changes.";
  }

  /** The conversation that the composer replies to, if it doesn't start one. */
  private get replyingTo(): Conversation | null {
    return this.panelTab === "prompts" && this.settings.showPanel
      ? this.conversations.current
      : null;
  }

  private createComposer(isReply: boolean): Composer {
    const composer: Composer = new Composer({
      onSend: (prompt, attachments) =>
        void this.sendPrompt(composer, isReply ? this.replyingTo : null, prompt, attachments),
      onPoint: () => {
        this.pointingComposer = composer;
        this.setPointing(!this.isPointing);
      },
      onClearArea: () => this.setArea(null),
      onError: (message) => this.showNote(message),
      onStop: () => void api.stopAgent(),
      onChangeSettings: (changes) =>
        void this.saveAgentSettings(changes, isReply ? this.replyingTo?.agent.id : this.agent?.id),
    });
    return composer;
  }

  /** Updates the box that starts conversations, and the one that replies to the open one. */
  private updateComposer(): void {
    const reply = this.replyingTo;
    if (reply !== null) {
      reply.isUnread = false;
    }
    const isWorking = this.conversations.all.some(({ isRunning }) => isRunning);
    const hasUnread = this.conversations.all.some(({ isUnread }) => isUnread);
    this.tabButtons.prompts.classList.toggle("unread", isWorking || hasUnread);
    // Conversations from before can still be read
    this.tabButtons.prompts.hidden =
      this.agent === undefined && this.conversations.all.length === 0;

    const area = this.area === null ? null : `Area on slide ${this.area.slideIndex + 1}`;
    const update = (composer: Composer, agent: AgentInfo | undefined, isReply: boolean) => {
      composer.element.hidden = agent === undefined;
      if (agent !== undefined) {
        composer.update({
          agent,
          settings: combineAgentSettings(this.settingsFiles, agent.id),
          sendKey: this.settings.sendKey,
          isReply,
          isRunning: this.isAgentRunning,
          area,
          isPointing: this.isPointing && this.pointingComposer === composer,
        });
      }
    };
    const replyAgent = this.agents.find(({ id }) => id === reply?.agent.id);
    update(this.composer, this.agent, false);
    update(this.replyComposer, replyAgent, true);
    this.composerSlot.hidden = !this.isComposerShown;
    this.layOut();
  }

  /** Whether the box to start a conversation is over the slide */
  private get isComposerShown(): boolean {
    return this.settings.showComposer && this.agent !== undefined;
  }

  /** Continues a conversation, or starts one, about what's on the screen. */
  private async sendPrompt(
    composer: Composer,
    reply: Conversation | null,
    prompt: string,
    attachments: Attachment[],
  ): Promise<void> {
    const { session, slide } = this;
    if (this.finishNudge() || session === null || slide === null || this.isBusy) {
      this.showNote("Wait for the slide to finish loading, then try again.");
      return;
    }
    const agent = this.agent;
    if (reply === null && agent === undefined) {
      return;
    }
    const conversation = reply ?? this.conversations.add(getTitle(prompt), agent!);
    this.stopPlaying();
    this.hideNote();
    this.hideMessage();
    composer.clear();
    const area = this.area?.slideIndex === this.position.slideIndex ? this.area.bounds : null;
    const image = this.getImage(session, area);
    const view = await this.describeView(slide, conversation);
    const imageCount = attachments.length;
    const summary = [
      this.getViewSummary(),
      area !== null && "an area",
      imageCount > 0 && (imageCount === 1 ? "1 image" : `${imageCount} images`),
    ]
      .filter(Boolean)
      .join(" · ");
    this.setPointing(false);
    this.setArea(null);
    await this.sendToAgent(conversation, prompt, summary, async () => ({
      view,
      image,
      attachments,
    }));
  }

  /** Sends a message to an agent, and then shows what's different. */
  private async sendToAgent(
    conversation: Conversation,
    prompt: string,
    place: string,
    getContext: () => Promise<Pick<AgentRequest, "attachments" | "image" | "view">>,
  ): Promise<void> {
    const { agent } = conversation;
    const before = this.session?.presentation.slides.map(getSlideSummary) ?? [];
    const turn = this.conversations.createTurn(conversation, prompt, place);
    const beforeSlide = this.position.slideIndex;
    turn.beforeImage = this.getThumbnail(beforeSlide);
    turn.setStatus("Starting…");
    this.clearUndoableTurn();
    conversation.turns.at(-1)?.removeActions();
    conversation.isRunning = true;
    this.setAgentRunning(true);
    this.conversations.addTurn(conversation, turn);
    if (this.conversations.current !== conversation) {
      this.conversations.open(conversation);
    }
    const wasStarted = !this.replyComposer.isFocused;
    this.showTab("prompts", true);
    // Typing can go on where it was, since a new conversation can be started while this one works
    if (!wasStarted) {
      this.replyComposer.focus();
    }

    const { effort, modelId: model } = getChoices(
      agent,
      combineAgentSettings(this.settingsFiles, agent.id),
    );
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
        canEditSharedCode: this.isEditingSharedCode,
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
    await this.finishAgent(conversation, turn, before, result, failure, beforeSlide);
  }

  private async finishAgent(
    conversation: Conversation,
    turn: Turn,
    before: SlideSummary[],
    result: AgentResult | null,
    failure: string | null,
    beforeSlide: number,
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
    turn.setChanges(result?.changes ?? []);

    const error =
      result === null ? (failure ?? `${conversation.agent.name} stopped.`) : result.error;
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
                  area: null,
                },
                image: null,
                attachments: [],
              }),
            ),
        },
        ["Ask to fix it"],
      );
      this.conversations.change(conversation, () => {
        turn.showChanges();
        turn.setStatus(`The presentation doesn’t load any more: ${reason}`, fixButton);
      });
      this.saveConversation(conversation);
      return;
    }
    const names = files.map((file) => file.split("/").at(-1)).join(", ");
    const summary = files.length === 0 ? "No files changed." : `Changed ${names}.`;
    if (files.length > 0) {
      this.showChanges(before);
      // Shows the slide that changed, next to how it was if that's known
      const { slideIndex } = this.position;
      turn.afterImage = this.getThumbnail(slideIndex);
      if (
        slideIndex !== beforeSlide ||
        before.length !== this.session?.presentation.slides.length
      ) {
        turn.beforeImage = null;
      }
    }
    this.conversations.change(conversation, () => {
      turn.showChanges();
      turn.setStatus(error === null ? summary : `${error} ${summary}`);
    });
    this.saveConversation(conversation);
  }

  /** Puts back the files that a turn changed, as long as they haven't changed since. */
  private async undoTurn(conversation: Conversation, turn: Turn): Promise<void> {
    if (turn.isUndone || this.isBusy || this.isLocked() || turn.changes.length === 0) {
      return;
    }
    const history = await this.tryRequest(api.revertChanges({ changes: turn.changes }));
    if (history?.didChange === true) {
      this.hideNote();
      turn.isUndone = true;
      this.conversations.change(conversation, () => {
        turn.showChanges();
        turn.setStatus("Undone.");
      });
      conversation.news.add(
        `The person undid what you changed after they said: “${shorten(turn.prompt, MAX_TITLE_LENGTH)}”`,
      );
      this.saveConversation(conversation);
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
    return (
      this.panelTab === "prompts" &&
      this.settings.showPanel &&
      this.conversations.current === conversation
    );
  }

  /** Shows a tab next to the slide, and shows the panel too if it's asked to. */
  private showTab(tab: PanelTab, shouldShowPanel = false): void {
    this.panelTab = tab;
    localStorage.setItem(PANEL_TAB_KEY, tab);
    this.panel.hidden = tab !== "properties";
    this.conversations.element.hidden = tab !== "prompts";
    for (const [name, button] of Object.entries(this.tabButtons)) {
      button.ariaPressed = String(name === tab);
    }
    this.codePanel.setOpen(tab === "code");
    if (tab === "code") {
      void this.updatePanel();
    }
    if (shouldShowPanel && !this.settings.showPanel) {
      void this.saveSettings({ showPanel: true });
    }
    this.updateComposer();
    this.conversations.update();
  }

  /** Shows a tab, or hides the panel if that tab is already showing. */
  private toggleTab(tab: PanelTab): void {
    if (this.settings.showPanel && this.panelTab === tab) {
      void this.saveSettings({ showPanel: false });
    } else {
      this.showTab(tab, true);
    }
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
    const startSession = this.session;
    const startBuildError = this.getBuildError();
    const startLoadError = this.loadError;
    const startTime = performance.now();
    while (performance.now() - startTime < RELOAD_TIMEOUT) {
      await new Promise((resolve) => window.setTimeout(resolve, RELOAD_POLL_DELAY));
      const { session } = this;
      // An error from before the change only counts once the change has had time to fix it
      const hasStarted = performance.now() - startTime > RELOAD_START_TIMEOUT;
      const buildError = this.getBuildError();
      if (buildError !== null && (buildError !== startBuildError || hasStarted)) {
        return false;
      }
      if (
        session === null &&
        this.loadError !== null &&
        (this.loadError !== startLoadError || hasStarted)
      ) {
        return false;
      }
      if (session !== null && session !== startSession) {
        return true;
      }
      // Changes to files that the presentation doesn't use don't reload it
      if (session === startSession && performance.now() - startTime > RELOAD_START_TIMEOUT) {
        return true;
      }
    }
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
      area: this.area?.slideIndex === slideIndex ? this.getAreaText() : null,
    };
  }

  /** Returns a picture of the slide, unless it has something that the browser won't share. */
  private getImage({ renderer }: Session, area: Bounds | null): string | null {
    const { canvas } = renderer.state;
    if (!canvas) {
      return null;
    }
    const scale = Math.min(1, AGENT_IMAGE_WIDTH / canvas.width);
    const copy = createElement("canvas", {
      width: Math.round(canvas.width * scale),
      height: Math.round(canvas.height * scale),
    });
    const context = copy.getContext("2d");
    context?.drawImage(canvas, 0, 0, copy.width, copy.height);
    if (context && area !== null) {
      context.strokeStyle = "#ff2d2d";
      context.lineWidth = Math.max(2, copy.width / 400);
      context.strokeRect(area.x * scale, area.y * scale, area.width * scale, area.height * scale);
    }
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
    return getPropertySource(this.session!.runtime, trace, holder, key, this.isEditingSharedCode);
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

  // Deck

  private toggleGrid(isOpen = !this.gridView.isOpen): void {
    this.gridView.setOpen(isOpen);
    this.gridButton.ariaPressed = String(isOpen);
  }

  /** Returns the folder of each slide's code, relative to the project, to group slides by. */
  private async getSlideSections(): Promise<(string | null)[]> {
    const slides = this.session?.presentation.slides ?? [];
    const calls = await Promise.all(slides.map((slide) => this.loadSlideCalls(slide)));
    return calls.map((slideCalls) => {
      const displayPath = slideCalls[0]?.displayPath;
      if (displayPath === undefined) {
        return null;
      }
      // Slides at the top of the project's code aren't in a section of their own
      const directory = displayPath.split("/").slice(0, -1).join("/");
      return directory.replace(/^src(\/|$)/, "") || null;
    });
  }

  private async setThemeValue(
    group: ThemeGroup,
    value: ThemeValue,
    text: string,
  ): Promise<boolean> {
    if (this.isBusy || this.isLocked()) {
      return false;
    }
    const history = await this.tryRequest(api.setThemeValue({ file: group.file, value, text }));
    if (history?.didChange) {
      this.palette = null;
      await this.waitForReload();
    }
    return history !== null;
  }

  private async insertLibraryImage(image: DeckImage): Promise<void> {
    if (this.session === null || this.isBusy || this.isLocked()) {
      return;
    }
    const size = await new Promise<{ width: number; height: number }>((resolve) => {
      const element = new Image();
      element.onload = () =>
        resolve({ width: element.naturalWidth, height: element.naturalHeight });
      element.onerror = () => resolve({ width: 800, height: 800 });
      element.src = this.getImageUrl(image);
    });
    const area = this.getAvailableArea();
    const scale = Math.min(1, (area.width * 0.6) / size.width, (area.height * 0.6) / size.height);
    const placement = this.getPlacement({
      width: Math.round(size.width * scale),
      height: Math.round(size.height * scale),
    });
    await this.insertObject((slide) =>
      api.addImage({ slide, name: image.name, data: null, placement }),
    );
  }

  /** Returns where the presentation serves an image from, which is under Vite's base. */
  private getImageUrl({ name }: DeckImage): string {
    const base = new URL(document.body.dataset["presentation"] ?? "/", location.href);
    const directory = base.pathname.endsWith("/")
      ? base.pathname
      : base.pathname.replace(/[^/]*$/, "");
    return directory + name.split("/").map(encodeURIComponent).join("/");
  }

  private async exportDeck(kind: ExportKind): Promise<void> {
    const names: Record<ExportKind, string> = {
      pdf: "a PDF",
      powerpoint: "a PowerPoint file",
      images: "images",
      notes: "speaker notes",
    };
    this.showMessage(`Exporting ${names[kind]}. This can take a minute…`);
    try {
      const { file } = await api.exportDeck({ kind });
      this.hideMessage();
      const name = file.split("/").at(-1) ?? file;
      this.showNote(
        `Exported ${name}.`,
        createElement("button", { onclick: () => void api.revealFile({ file }) }, ["Show file"]),
      );
    } catch (error) {
      this.showMessage(error instanceof Error ? error.message : String(error), true);
    }
  }

  // Code

  /** Shows the code for something in the code panel, and scrolls to it if it's different. */
  private showCode(location: SiteInfo | undefined): void {
    const place =
      location === undefined
        ? null
        : { file: location.file, start: location.start, end: location.end };
    const key = place === null ? "" : `${place.file}:${place.start}`;
    const shouldScroll = key !== this.codeKey;
    this.codeKey = key;
    void this.codePanel.show(place, shouldScroll);
  }

  private async saveCode(
    file: string,
    before: string,
    code: string,
  ): Promise<CodeSaveResult | null> {
    if (this.isAgentRunning) {
      this.showNote("Wait for the change that’s being made, or stop it first.");
      return null;
    }
    try {
      const result = await api.saveCode({ file, before, code });
      if (result.history !== null) {
        // A note about the last edit would now change this instead
        this.hideNote();
        this.undoButton.disabled = !result.history.canUndo;
        this.redoButton.disabled = !result.history.canRedo;
        this.onFilesChange();
      }
      return result;
    } catch (error) {
      this.showNote(error instanceof Error ? error.message : String(error));
      return null;
    }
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
    this.sharedCodeButton.hidden = !hasLibrary && !this.isEditingSharedCode;
    this.fitHeader();
    this.showCode(selection === null ? slideCalls[0] : this.getLocation(selection.object));
    const extras = this.getExtraSelections();
    if (selection !== null && extras.length > 0) {
      this.showPanel(this.createMultiplePanel([selection, ...extras]));
      return;
    }
    if (selection === null) {
      const presentationCalls = await this.loadComponentCalls(
        (await this.loadSlideCalls(session.presentation)).slice(0, 1),
      );
      if (!isCurrent()) {
        return;
      }
      const found = findItem(
        session.runtime,
        session.presentation.slides,
        this.position.slideIndex,
      );
      this.showPanel(
        ...animationSection,
        this.createTitle(this.slide.title || "Untitled", [
          ["copy", "Duplicate this slide (⌘D)", () => this.duplicateSlide(), found !== null],
          ["trash", "Remove this slide", () => this.removeSlide(), found !== null],
        ]),
        ...slideCalls.slice(0, 1).map((info) => this.createLocationButton(info)),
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
        createElement("section", { className: "group" }, [
          createElement("h3", {}, ["Objects"]),
          this.createObjectList(children, []),
        ]),
        ...presentationCalls.flatMap((call) =>
          this.createOptions(
            {
              ...call,
              name: "Presentation",
              options: call.options.filter(({ name }) => PRESENTATION_OPTIONS.includes(name)),
            },
            true,
            () => true,
          ),
        ),
      );
      return;
    }

    const { object, parents } = selection;
    const current = this.getCurrentState(object);
    const properties = Object.entries(current)
      .filter(([key, value]) => !HIDDEN_KEYS.has(key) && isSimpleValue(key, value))
      .sort(([a], [b]) => getKeyOrder(a) - getKeyOrder(b));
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
      this.createTitle(this.getLabel(object), [
        ["copy", "Duplicate (⌘D)", () => this.duplicateObject(), found?.count === 1],
        ...(object.objectType === "Group"
          ? [
              ["ungroup", "Ungroup (⇧⌘G)", () => this.ungroupSelection(), found?.count === 1] as [
                IconName,
                string,
                () => Promise<void>,
                boolean,
              ],
            ]
          : []),
        [
          "forward",
          "Bring forward, in front of the next object",
          () => this.reorderObject(1),
          found !== null && canReorder(found.startIndex + found.count),
        ],
        [
          "backward",
          "Send backward, behind the previous object",
          () => this.reorderObject(-1),
          found !== null && canReorder(found.startIndex - 1),
        ],
        [
          "trash",
          found !== null && found.count > 1
            ? `Remove all ${found.count} (Delete)`
            : "Remove (Delete)",
          () => this.removeObject(),
          found !== null,
        ],
      ]),
      ...(location === undefined ? [] : [this.createLocationButton(location)]),
      this.createNameField(found),
      ...componentCalls.flatMap((call) =>
        this.createOptions(
          // Anything that's also a property of the object is listed with the rest of them
          { ...call, options: call.options.filter((option) => !isProperty(object, option)) },
          true,
          ({ isRequired, text }) => isRequired || text !== null,
        ),
      ),
      ...this.createLockInfo(properties.map(([key]) => this.getSource(object, key))),
      ...this.createPropertyGroups(object, properties),
      ...(children.length === 0
        ? []
        : [
            createElement("section", { className: "group" }, [
              createElement("h3", {}, ["Contents"]),
              this.createObjectList(children, [...parents, object]),
            ]),
          ]),
    );
  }

  /** Shows what can be done with several objects at once. */
  private createMultiplePanel(selections: Selection[]): HTMLElement {
    const createButton = (
      icon: IconName,
      title: string,
      onClick: () => Promise<void>,
      isEnabled = true,
    ) =>
      createElement(
        "button",
        {
          className: "icon-button",
          title,
          ariaLabel: title,
          disabled: !isEnabled,
          onclick: () => void onClick(),
        },
        [createIcon(icon)],
      );
    const count = selections.length;
    return createElement("div", {}, [
      this.createTitle(`${count} objects`, [
        ["group", "Group (⌘G)", () => this.groupSelection(), true],
      ]),
      createElement("p", { className: "hint-text" }, [
        "Drag any of them to move them all. Shift-click to add or remove objects.",
      ]),
      createElement("section", { className: "group" }, [
        createElement("h3", {}, ["Align"]),
        createElement("div", { className: "button-row" }, [
          createButton("alignLeft", "Align left edges", () => this.align("left")),
          createButton("alignCenter", "Align centers", () => this.align("center")),
          createButton("alignRight", "Align right edges", () => this.align("right")),
          createElement("span", { className: "separator" }),
          createButton("alignTop", "Align top edges", () => this.align("top")),
          createButton("alignMiddle", "Align middles", () => this.align("middle")),
          createButton("alignBottom", "Align bottom edges", () => this.align("bottom")),
        ]),
        createElement("h3", {}, ["Distribute"]),
        createElement("div", { className: "button-row" }, [
          createButton(
            "distributeX",
            "Space out evenly from left to right",
            () => this.distribute("x"),
            count > 2,
          ),
          createButton(
            "distributeY",
            "Space out evenly from top to bottom",
            () => this.distribute("y"),
            count > 2,
          ),
        ]),
      ]),
      createElement("section", { className: "group" }, [
        createElement("h3", {}, ["Selected"]),
        createElement(
          "ul",
          {},
          selections.map(({ object }) =>
            createElement("li", {}, [
              createElement(
                "button",
                {
                  title: "Shift-click to remove it from the selection",
                  onclick: (event) =>
                    event.shiftKey
                      ? this.toggleExtra(object)
                      : this.select(object, selections[0]!.parents),
                  onpointerenter: () => this.showHover(object),
                  onpointerleave: () => this.showHover(null),
                },
                [createIcon(getObjectIcon(object)), this.getLabel(object)],
              ),
            ]),
          ),
        ),
      ]),
    ]);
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

  /** Shows the name of what's selected, with buttons for what can be done with it. */
  private createTitle(
    title: string,
    actions: [icon: IconName, title: string, onClick: () => Promise<void>, isEnabled: boolean][],
  ): HTMLElement {
    return createElement("div", { className: "panel-title" }, [
      createElement("h2", {}, [title]),
      createElement(
        "div",
        { className: "actions" },
        actions.map(([icon, label, onClick, isEnabled]) =>
          createElement(
            "button",
            {
              className: "icon-button",
              title: label,
              ariaLabel: label,
              disabled: !isEnabled,
              onclick: () => void onClick(),
            },
            [createIcon(icon)],
          ),
        ),
      ),
    ]);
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
    // A slide's title comes before its notes, whatever order the slide's options are in
    const getOrder = ({ name: optionName }: ComponentOption) =>
      hasHeading || !MAIN_SLIDE_OPTIONS.includes(optionName)
        ? MAIN_SLIDE_OPTIONS.length
        : MAIN_SLIDE_OPTIONS.indexOf(optionName);
    const mainOptions = editableOptions
      .filter((option) => isShort || isMain(option))
      .sort((a, b) => getOrder(a) - getOrder(b));
    const otherOptions = editableOptions.filter((option) => !mainOptions.includes(option));
    return [
      createElement("section", { className: "group" }, [
        createElement("h3", {}, [hasHeading ? `${name} options` : "Slide"]),
        createRows(mainOptions),
        ...(otherOptions.length === 0
          ? []
          : [
              createElement("details", { className: "more", open: mainOptions.length === 0 }, [
                createElement("summary", {}, [`More ${hasHeading ? name : "slide"} options`]),
                createRows(otherOptions),
              ]),
            ]),
      ]),
    ];
  }

  private createOptionRow(site: SiteId, option: ComponentOption): HTMLElement[] {
    const { defaultText, description, name, path, text, type, value } = option;
    const info = this.infos.get(site);
    const input = createOptionInput(
      option,
      (newValue) => {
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
      },
      () => this.getPaletteColors(),
    );
    input?.setAttribute("aria-label", name);
    const hasHint = text !== null && (input === null || value === null || type.kind === "other");
    if (type.kind === "list" && input !== null) {
      // A table needs the whole width
      return [
        createElement("dt", { className: "wide", title: description || name }, [
          getOptionLabel(name),
        ]),
        createElement("dd", { className: "wide" }, [input]),
      ];
    }
    return [
      createElement("dt", { title: description || name }, [getOptionLabel(name)]),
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
            `Some properties are set by shared code in ${lock.library}.`,
            lock.isEditable && !this.isEditingSharedCode && this.createSharedCodeButton(),
          ]),
        ];
  }

  /** Shows an object's properties in sections, with the ones that are rarely changed hidden. */
  private createPropertyGroups(
    object: SlideObject,
    properties: [string, unknown][],
  ): HTMLElement[] {
    const isSetInCode = (key: string) => this.getSource(object, key).text !== null;
    const groups = groupProperties(object.objectType, properties, isSetInCode);
    return groups.map(({ isMinor, main, minor, name }) => {
      const createFields = (entries: [string, unknown][]) =>
        createElement(
          "div",
          { className: "fields" },
          entries.flatMap(([key, value]) => this.createPropertyField(object, key, value)),
        );
      const contents = [
        main.length > 0 && createFields(main),
        minor.length > 0 &&
          createElement("details", { className: "more" }, [
            createElement("summary", {}, [`More ${name.toLowerCase()} properties`]),
            createFields(minor),
          ]),
      ];
      return isMinor
        ? createElement("details", { className: "group" }, [
            createElement("summary", {}, [name]),
            ...contents,
          ])
        : createElement("section", { className: "group" }, [
            createElement("h3", {}, [name]),
            ...contents,
          ]);
    });
  }

  /** Returns the colors that the presentation uses the most. */
  private getPaletteColors(): PaletteColor[] {
    if (this.palette === null && this.session !== null) {
      const colors: Color[] = [];
      const visit = (object: SlideObject) => {
        for (const [key, value] of Object.entries(object)) {
          if (/color$/i.test(key) && key !== "previewColor" && isColor(value)) {
            colors.push(value);
          }
        }
        getChildren(object).forEach(visit);
      };
      this.session.presentation.slides.forEach(({ objects }) => objects.forEach(visit));
      this.palette = getPalette(colors);
    }
    return this.palette ?? [];
  }

  /** Suggests the fonts that the presentation already uses. */
  private updateFontList(presentation: Presentation): void {
    const fonts = new Set<string>();
    const visit = (object: SlideObject) => {
      const { fontFamily } = object as unknown as Partial<Record<string, unknown>>;
      if (typeof fontFamily === "string" && fontFamily !== "") {
        fonts.add(fontFamily);
      }
      getChildren(object).forEach(visit);
    };
    presentation.slides.forEach(({ objects }) => objects.forEach(visit));
    this.fontList.replaceChildren(
      ...[...fonts].sort().map((font) => createElement("option", { value: font })),
    );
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

  private createPropertyField(object: SlideObject, key: string, value: unknown): HTMLElement[] {
    const { session, slide } = this;
    if (session === null || slide === null) {
      return [];
    }
    const { holder, isNew } = this.getTarget(object, key);
    const source = this.getSource(object, key);
    const isLocked = source.choice === null;
    const input =
      createPropertyInput(
        key,
        value,
        (newValue) => this.change({ [key]: newValue }, INPUT_SETTINGS),
        () => this.getPaletteColors(),
      ) ?? createElement("span", { className: "complex" }, ["Edit in code"]);
    input.setAttribute("aria-label", key);
    for (const control of [input, ...input.querySelectorAll("button, input, select")]) {
      control.toggleAttribute("disabled", isLocked);
    }

    const info =
      (source.site === null ? undefined : this.infos.get(source.site)) ??
      (holder.isAnimation ? this.getLocations(holder.source)[0] : undefined);
    const hint = isNew
      ? null
      : holder.isAnimation
        ? `Animated: ${source.text ?? info?.callee ?? ""}`
        : source.text;
    const field = createField({
      key,
      input,
      isAnimated: holder.isAnimation,
      isLocked,
      hint:
        hint !== null &&
        !isPlainCode(hint) &&
        createElement(
          "button",
          {
            className: "hint",
            title: `${hint}\n\nOpen in code editor`,
            onclick: () => info && void api.openInEditor(info),
          },
          [hint],
        ),
    });
    const label = field.querySelector("label");
    if (input instanceof HTMLInputElement && input.type === "number" && label !== null) {
      makeScrubbable(
        label,
        input,
        key,
        (newValue) => this.preview(object, { [key]: newValue }),
        (newValue) => void this.change({ [key]: newValue }, INPUT_SETTINGS),
        () => this.clearPreview(),
      );
    }
    return [field];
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
        [createIcon(getObjectIcon(object)), this.getLabel(object)],
      );
      return createElement("li", {}, [button]);
    });
    return createElement("ul", {}, items);
  }

  private getCurrentState(object: SlideObject): Record<string, unknown> {
    return this.getCurrentObject(object) as unknown as Record<string, unknown>;
  }

  // Messages

  /** Leaves out the shared code button's label when the header doesn't have room for it. */
  private fitHeader(): void {
    const end = this.sharedCodeButton.parentElement;
    if (end === null) {
      return;
    }
    this.sharedCodeButton.classList.remove("is-compact");
    // The header's end is aligned right, so what doesn't fit spills out on the left
    const isCut =
      this.sharedCodeButton.getBoundingClientRect().left < end.getBoundingClientRect().left;
    this.sharedCodeButton.classList.toggle("is-compact", isCut);
  }

  private setEditingSharedCode(isEditingSharedCode: boolean): void {
    this.isEditingSharedCode = isEditingSharedCode;
    this.sharedCodeLabel.textContent = isEditingSharedCode
      ? "Done editing shared code"
      : "Edit shared code";
    this.sharedCodeButton.ariaLabel = this.sharedCodeLabel.textContent;
    this.sharedCodeButton.ariaPressed = String(isEditingSharedCode);
    this.fitHeader();
    document.body.classList.toggle("editing-shared-code", isEditingSharedCode);
    this.hideNote();
    void this.updatePanel();
  }

  /** Explains why an object can't be changed, and offers what can be done about it. */
  private showLock(object: SlideObject, sources: PropertySource[]): void {
    const lock = sources.find((source) => source.lock !== null)?.lock;
    this.showNote(
      lock
        ? `This comes from shared code in ${lock.library}${lock.isEditable ? "." : ", which can’t be changed here."}`
        : "The code for this cannot be edited visually.",
      lock?.isEditable === true && this.createSharedCodeButton(),
      this.createOpenButton(object),
    );
  }

  private createSharedCodeButton(): HTMLElement {
    return createElement("button", { onclick: () => this.setEditingSharedCode(true) }, [
      "Edit shared code",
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
    this.message.classList.toggle("loading", text.endsWith("…"));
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

  /** Opens the presentation in another tab, starting at the slide that's showing here. */
  private present(): void {
    const url = new URL(document.body.dataset["presentation"] ?? "/", window.location.href);
    const title = this.session?.presentation.title;
    if (title !== undefined) {
      // The presentation starts where it was last, if that was recently
      const state = {
        title,
        slideIndex: this.position.slideIndex,
        buildIndex: 0,
        timestamp: Date.now(),
      };
      try {
        localStorage.setItem(`presenterState:${url.pathname}:${title}`, JSON.stringify(state));
      } catch {
        // It starts at the beginning instead
      }
    }
    window.open(url, "_blank");
  }

  /** Changes how big the slide is, keeping the middle of what's visible in the same place. */
  private setZoom(zoom: number): void {
    const newZoom = Math.min(MAX_ZOOM, Math.max(1, zoom));
    if (Math.abs(newZoom - this.zoom) < 0.001) {
      return;
    }
    const { clientHeight, clientWidth, scrollHeight, scrollLeft, scrollTop, scrollWidth } =
      this.workspace;
    const centerX = (scrollLeft + clientWidth / 2) / scrollWidth;
    const centerY = (scrollTop + clientHeight / 2) / scrollHeight;
    this.zoom = newZoom;
    this.layOut();
    this.workspace.scrollLeft = centerX * this.workspace.scrollWidth - clientWidth / 2;
    this.workspace.scrollTop = centerY * this.workspace.scrollHeight - clientHeight / 2;
  }

  /** Makes the stage as large as it can be while matching the shape of the slides. */
  private layOut(): void {
    const { height, width } = this.session?.presentation.size ?? { width: 16, height: 9 };
    // The box to ask for a change goes over the bottom, and leaves room for itself when it's short
    const reserve = this.isComposerShown ? COMPOSER_SPACE : 0;
    this.workspace.style.paddingBottom = `${reserve + (this.zoom > 1 ? 24 : 0)}px`;
    const { clientWidth } = this.workspace;
    const clientHeight = this.workspace.clientHeight - reserve;
    const padding = 24;
    const fitScale = Math.min(
      (clientWidth - 2 * padding) / width,
      (clientHeight - 2 * padding) / height,
    );
    const scale = fitScale * this.zoom;
    this.workspace.classList.toggle("zoomed", this.zoom > 1);
    this.zoomLabel.textContent = this.zoom === 1 ? "Fit" : `${Math.round(this.zoom * 100)}%`;
    // Stays on whole pixels when it's centered, so that everything on top of the slide lines up
    const round = (size: number, space: number) => space - 2 * Math.round((space - size) / 2);
    this.stage.style.width = `${round(width * scale, clientWidth)}px`;
    this.stage.style.height = `${round(height * scale, clientHeight)}px`;
    if (this.zoom > 1) {
      this.stage.style.width = `${Math.round(width * scale)}px`;
      this.stage.style.height = `${Math.round(height * scale)}px`;
    }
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
    this.showExtraOutlines();
    this.showGhost();
    this.showArea();
  }

  // Pointing

  private setPointing(isPointing: boolean): void {
    this.isPointing = isPointing;
    this.areaStart = null;
    this.overlay.classList.toggle("pointing", isPointing);
    if (isPointing) {
      this.showHover(null);
      this.showMessage(
        "Drag a box around the part of the slide to ask about. Press Escape to stop.",
      );
    } else {
      this.hideMessage();
    }
    this.updateComposer();
  }

  private setArea(area: Editor["area"]): void {
    this.area = area;
    this.showArea();
    this.updateComposer();
  }

  /** Outlines the area that's pointed to, if it's on this slide. */
  private showArea(): void {
    const { area } = this;
    const isShown = area !== null && area.slideIndex === this.position.slideIndex;
    this.showOutline(this.areaBox, isShown ? area.bounds : null);
  }

  /** Describes the area that's pointed to, like "x 120 to 840, y 300 to 560". */
  private getAreaText(): string | null {
    const { area } = this;
    if (area === null) {
      return null;
    }
    const { height, width, x, y } = area.bounds;
    const round = Math.round;
    return `Slide ${area.slideIndex + 1}, x ${round(x)} to ${round(x + width)}, y ${round(y)} to ${round(y + height)}`;
  }

  /** Shows where the selected object starts out in the build, if it moves or changes size. */
  private showGhost(): void {
    const { selection, session } = this;
    const { buildIndex, slideIndex } = this.position;
    const end = selection && session?.hitTester.getBounds(selection.object);
    const isShown =
      selection !== null &&
      session !== null &&
      end != null &&
      buildIndex > 0 &&
      this.drag === null &&
      this.playFrame === null &&
      this.previewChanges.length === 0;
    let start: Bounds | null = null;
    if (isShown) {
      const key = `${slideIndex}:${buildIndex}:${selection.path.childIndices.join()}`;
      if (this.ghostKey?.session !== session || this.ghostKey.key !== key) {
        // The slide is drawn as it is before the build, then back again before it's on the screen
        session.renderer.renderSlide(slideIndex, buildIndex - 1);
        session.hitTester.reset();
        const bounds = session.hitTester.getBounds(selection.object);
        session.renderer.renderSlide(slideIndex, buildIndex);
        session.hitTester.reset();
        this.ghostKey = { session, key, bounds };
      }
      start = this.ghostKey.bounds;
    }
    const scale = this.getCanvasScale();
    const isDifferent =
      start !== null &&
      end != null &&
      [start.x - end.x, start.y - end.y, start.width - end.width, start.height - end.height].some(
        (difference) => Math.abs(difference * scale) > 2,
      );
    this.showOutline(this.ghost, isDifferent ? start : null);
    this.motionPath.replaceChildren();
    this.motionPath.classList.add("motion-path");
    const canvasRect = session?.renderer.state.canvas?.getBoundingClientRect();
    if (!isDifferent || !start || !end || !canvasRect) {
      return;
    }
    const center = ({ height, width, x, y }: Bounds) => ({
      x: canvasRect.left + (x + width / 2) * scale,
      y: canvasRect.top + (y + height / 2) * scale,
    });
    const from = center(start);
    const to = center(end);
    if (Math.hypot(to.x - from.x, to.y - from.y) < 8) {
      return;
    }
    const namespace = "http://www.w3.org/2000/svg";
    const line = document.createElementNS(namespace, "line");
    line.setAttribute("x1", String(from.x));
    line.setAttribute("y1", String(from.y));
    line.setAttribute("x2", String(to.x));
    line.setAttribute("y2", String(to.y));
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const head = document.createElementNS(namespace, "path");
    const size = 8;
    const corner = (offset: number) =>
      `${to.x - size * Math.cos(angle + offset)},${to.y - size * Math.sin(angle + offset)}`;
    head.setAttribute("d", `M${corner(0.5)}L${to.x},${to.y}L${corner(-0.5)}`);
    const dot = document.createElementNS(namespace, "circle");
    dot.setAttribute("cx", String(from.x));
    dot.setAttribute("cy", String(from.y));
    dot.setAttribute("r", "3");
    this.motionPath.append(line, head, dot);
  }

  private showExtraOutlines(): void {
    const extras = this.getExtraSelections();
    while (this.extraOutlines.length < extras.length) {
      const outline = createElement("div", { className: "outline extra" });
      this.overlay.append(outline);
      this.extraOutlines.push(outline);
    }
    this.extraOutlines.forEach((outline, index) => {
      const object = extras[index]?.object;
      const bounds =
        object && this.playFrame === null ? this.session?.hitTester.getBounds(object) : null;
      this.showOutline(outline, bounds ?? null);
    });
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

/** Returns the box between two corners, inside the slide. */
function getBoundsBetween(a: Point, b: Point, size: { width: number; height: number }): Bounds {
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
  const x1 = clamp(Math.min(a.x, b.x), size.width);
  const x2 = clamp(Math.max(a.x, b.x), size.width);
  const y1 = clamp(Math.min(a.y, b.y), size.height);
  const y2 = clamp(Math.max(a.y, b.y), size.height);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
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
function getObjectIcon({ objectType }: SlideObject): IconName {
  const icons: Record<string, IconName> = {
    Text: "text",
    Rectangle: "rectangle",
    Circle: "circle",
    Line: "line",
    Arrow: "arrow",
    Image: "image",
  };
  return icons[objectType] ?? "component";
}

/** Whether code is only a value, so there's nothing about it that the value doesn't show. */
function isPlainCode(code: string): boolean {
  return (
    (/^["'\d\-[]/.test(code) && !code.includes("(")) ||
    /^[A-Z]\w*\.[A-Z_]+$/.test(code) ||
    /^Color\([^()]*\)$/.test(code)
  );
}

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

/** Creates the Presenter.js logo, which is also the page's icon. */
function createLogo(): HTMLElement {
  const icon = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (icon !== null) {
    icon.href = `data:image/svg+xml,${encodeURIComponent(LOGO_SVG)}`;
  }
  const logo = createElement("span", { className: "logo", ariaHidden: "true" });
  logo.innerHTML = LOGO_SVG;
  return logo;
}

/** Writes an option's name as a label, like "Font size" for `fontSize`. */
function getOptionLabel(name: string): string {
  const words = name
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Joins things like “a, b, and c”. */
function formatList(items: string[]): string {
  return new Intl.ListFormat("en", { type: "conjunction" }).format(items);
}
