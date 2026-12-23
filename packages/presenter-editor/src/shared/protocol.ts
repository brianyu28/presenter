import { SettingsChanges, SettingsFiles, SettingsScope } from "./settings";

/** Where the editor's page, scripts, and API are served from. */
export const EDITOR_PATH = "/__presenter-editor/";
export const TOKEN_HEADER = "x-presenter-editor-token";
/** Where to send an `AgentRequest` */
export const AGENT_PATH = "api/runAgent";
/**
 * Where to send a file's contents as they are, for an edit that adds it to the public folder. The
 * response is `{ upload }`, which the edit refers to it by.
 */
export const UPLOAD_PATH = "api/upload";
/** The largest file that can be added to the public folder from the editor, in bytes */
export const MAX_UPLOAD_SIZE = 1_000_000_000;

/** Identifies a call in a particular version of a source file. */
export type SiteId = string;

/** Identifies a particular version of a source file. */
export type ModuleKey = string;

/** A value that's written out in full in source code. */
export type StaticValue = string | number | boolean | null | StaticValue[];

export interface Range {
  readonly start: number;
  readonly end: number;
}

/** Code for a number, split up so that the number can be changed and the rest of it kept. */
export interface NumberCode {
  /** Everything before the number, like `LEFT` in `LEFT + 40`. Empty if there's only a number. */
  readonly prefix: string;
  /** The number at the end, or zero if there isn't one */
  readonly value: number;
}

/** Source code for a value, described by how it could be edited. */
export type Expression = Range & {
  readonly text: string;
  /** The property's name if the code is also its name, like `{ x }` */
  readonly shorthand: string | null;
  /**
   * Whether the code is a property that can be left out, since nothing else would give the property
   * a value instead, like a component's default
   */
  readonly isRemovable: boolean;
  readonly numberCode: NumberCode;
} & (
    | {
        readonly kind: "value";
        readonly value: StaticValue | Readonly<Record<string, StaticValue>>;
      }
    /** A call that could only have numbers for arguments, like `position(0.5, LEFT)` */
    | {
        readonly kind: "helper";
        readonly site: SiteId;
        readonly args: (Range & { readonly numberCode: NumberCode })[];
      }
    /** Text with parts that have their own styles */
    | { readonly kind: "text"; readonly lines: TextLineCode[] }
    | { readonly kind: "other" }
  );

/** Source code for a line of a text object's content. */
export interface TextLineCode {
  /** The code for a paragraph's options, if it has any */
  readonly props: string | null;
  /** The code for the style of each part of the line, or null for those without one */
  readonly units: ({
    readonly text: string;
    /** The code for each property, besides any that come from somewhere else */
    readonly properties: Record<string, string>;
  } | null)[];
}

/**
 * Presenter.js's interpolators for text and equations, which change them in other ways than text
 * fading and the parts of equations moving.
 */
export const CONTENT_INTERPOLATORS = ["retypeText", "switchText", "fadeEquation"] as const;

export type ContentInterpolatorName = (typeof CONTENT_INTERPOLATORS)[number];

/** Somewhere that a property could be changed. */
export interface TraceStep {
  /** The call that the code is part of, or that's in the function that it's part of */
  readonly site: SiteId;
  readonly module: ModuleKey;
  /** The library that the code is in, or null if it's in the presentation */
  readonly library: string | null;
  readonly isEditable: boolean;
  /** The function or constant that the code is in */
  readonly owner: string | null;
  /** A component that uses the code's value for more than one thing */
  readonly component: string | null;
  /** The constant that the code is the value of, or part of the value of */
  readonly constant: {
    readonly name: string;
    readonly isShared: boolean;
    /** The code that uses the constant */
    readonly user: { readonly module: ModuleKey; readonly owner: string | null };
  } | null;
  readonly action:
    | {
        readonly type: "replace";
        readonly expression: Expression;
        /** If the expression is an object, the property that it gives, which it might not have */
        readonly spreadKey: string | null;
      }
    /** Adds a property that isn't there, along with the objects to contain it given by `path` */
    | (AddTarget & { readonly type: "add"; readonly path: string[]; readonly key: string });
}

/** An object, a call that needs an object as another argument, or code that gives an object. */
export type AddTarget = Range & { readonly target: "object" | "call" | "expression" };

/** The code that gives a property its value. */
export interface PropertyTrace {
  /** Starts with the code closest to where the object is created. */
  readonly steps: TraceStep[];
  /** Whether the last step is what gives the value */
  readonly hasValue: boolean;
}

/**
 * What to trace to find the argument that a text object's content comes from, like `Text(85)` or
 * `Text.retype(title, "Hello")`. It gives the object's `value` if it's a number, or else its `text`.
 */
export const TEXT_CONTENT = "content";

/** The options of a number format that the editor changes, each traced as something like `format.style`. */
export const FORMAT_OPTIONS = [
  "style",
  "currency",
  "unit",
  "unitDisplay",
  "notation",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "prefix",
  "suffix",
] as const;

export interface TraceRequest {
  /** The calls that led to an object, starting with the innermost */
  readonly frames: { readonly site: SiteId; readonly result: string | null }[];
  readonly keys: string[];
}

export interface SiteInfo extends Range {
  readonly id: SiteId;
  /** Absolute path */
  readonly file: string;
  /** Path to show, relative to the project */
  readonly displayPath: string;
  readonly line: number;
  readonly column: number;
  readonly callee: string;
  /** The library that the call is in, or null if it's in the presentation */
  readonly library: string | null;
  /** The `const` that the call's result is kept in, if the call is its whole value */
  readonly variable: string | null;
}

/** A change to a source file. */
export type Change =
  | (Range & { readonly type: "replace"; readonly module: ModuleKey; readonly text: string })
  | (AddTarget & {
      readonly type: "add-properties";
      readonly module: ModuleKey;
      readonly path: string[];
      readonly properties: { readonly key: string; readonly text: string }[];
    })
  /** Removes a property, given where its value is */
  | (Range & { readonly type: "remove-property"; readonly module: ModuleKey })
  /** Imports a name from `presenter`, unless the file already imports it */
  | { readonly type: "import"; readonly module: ModuleKey; readonly name: string };

/**
 * A list in the code that has objects, slides, or animations in it, like the `objects` of a slide.
 */
export type ListSite = string;

export interface ListItem {
  readonly list: ListSite;
  /** Which of the list's elements it is, where something like `...labels` counts as one */
  readonly index: number;
}

/** A name that copied code uses, by where it is in the code. */
export interface ClipName extends Range {
  readonly name: string;
  /** Whether it's both a property's name and its value, like `{ x }` */
  readonly isShorthand: boolean;
}

/** Something that copied code imports. */
export interface ClipImport {
  readonly local: string;
  /** What the other file calls it: a name, "default", or "*" for everything */
  readonly imported: string;
  /** A package, or the full path of a file */
  readonly source: string;
}

/** Code for an object that's been copied, which can be pasted on any slide. */
export interface Clip {
  readonly text: string;
  /** Where the code uses what it imports, so that they can be renamed */
  readonly names: ClipName[];
  readonly imports: ClipImport[];
  /** The file that it came from */
  readonly file: string;
  /** Names from the file that it came from, which it can only be pasted in */
  readonly localNames: string[];
  /** What kind of object it is, like `Text` */
  readonly label: string;
  /** Constants from its file that it uses, which are added along with it if they're needed */
  readonly definitions: ClipDefinition[];
}

export interface ClipDefinition {
  readonly name: string;
  readonly clip: Clip;
  /** Whether it's an object in a group, which the copy needs its own copy of */
  readonly isObject: boolean;
}

/** A function that creates an object or a slide, like `CodeBlock` or `TitleSlide`. */
export interface Component {
  readonly id: string;
  /** What the code calls it, like `Text` or `Spark.Text` */
  readonly name: string;
  /** The library that it's from, or null if it's in the presentation */
  readonly library: string | null;
  readonly kind: "object" | "slide";
  readonly description: string;
}

export interface ColorValue {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

/** What a list's items are: plain values, or records of them like `{ label: "A", value: 3 }`. */
export type ListItemType =
  | { readonly kind: "string" | "number" | "boolean" }
  | {
      readonly kind: "record";
      readonly fields: { readonly name: string; readonly kind: "string" | "number" | "boolean" }[];
    };

/** A list option's value, whose records' keys are in the same order as the type's fields. */
export type ListValue = (
  string | number | boolean | Readonly<Record<string, string | number | boolean>>
)[];

/** How a slide is reached from the one before it, as it's written in the code. */
export interface TransitionValue {
  /** The kind of transition, or null if there isn't one */
  readonly type: "Match" | null;
  /** In milliseconds, or null if the code doesn't set it */
  readonly duration: number | null;
}

/** An option's value, or null to go back to its default. */
export type OptionValue = StaticValue | ColorValue | ListValue | TransitionValue;

export type OptionType =
  | {
      readonly kind: "string" | "text" | "number" | "boolean" | "color" | "transition" | "other";
    }
  | { readonly kind: "list"; readonly item: ListItemType }
  | {
      readonly kind: "choice";
      readonly choices: {
        readonly value: string | number;
        /** The constant for the value, like `Anchor.CENTER`, if there is one */
        readonly constant: { readonly name: string; readonly member: string } | null;
      }[];
    };

/** Which of a function's arguments an option is, and then its name if that argument is an object. */
export type OptionPath = readonly [number, ...string[]];

/** Something that can be configured about a component. */
export interface ComponentOption {
  readonly path: OptionPath;
  readonly name: string;
  readonly description: string;
  readonly type: OptionType;
  readonly isRequired: boolean;
  /** Code for the value that's used if the option isn't set, if it's known */
  readonly defaultText: string | null;
  /** The code that sets the option, or null if it isn't set */
  readonly text: string | null;
  /** The option's value, or null if it isn't set or it's calculated */
  readonly value: OptionValue;
}

/** Somewhere in the code that creates a component. */
export interface ComponentCall {
  readonly site: SiteId;
  readonly name: string;
  readonly options: ComponentOption[];
}

/** Where to put a new object: the middle of it, and a size to use if it needs one. */
export interface Placement {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Whether text goes in a box that's the placement's size, rather than growing as it's typed */
  readonly isBox?: boolean;
}

/** Where to put a new 3D model in its scene, and how much to scale it by. */
export interface ModelPlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
}

/** How to find an object in the code, so that an animation can refer to it. */
export interface ObjectReference {
  /** The calls that only created this object, and where it is in what each one returned */
  readonly calls: { readonly site: SiteId; readonly result: string }[];
  /** The code that put the object where it is, and which of the things from that code it is */
  readonly item: (ListItem & { readonly offset: number; readonly count: number }) | null;
}

/** Code for what one of an object's properties changes to. */
export interface AnimationProperty {
  readonly key: string;
  readonly text: string;
}

/** Animations from Presenter.js that only need an object. */
export type SimpleAnimation = "FadeIn" | "FadeOut" | "Show" | "Hide";

export type NewAnimation =
  | { readonly type: SimpleAnimation; readonly object: ObjectReference }
  | {
      readonly type: "Animate";
      readonly object: ObjectReference;
      /** Code for what the object's properties change to */
      readonly properties: AnimationProperty[];
      /**
       * Properties for more animations like this one, each in a build of its own after the last, like
       * one for each paragraph of some text. Only for animations that go in new builds.
       */
      readonly laterBuilds?: AnimationProperty[][];
      /** Whether the properties change at once, with `Update`, rather than over time */
      readonly isInstant?: boolean;
      /** Another call to `Animate` or `Update` whose function and options to use, to match it */
      readonly like?: SiteId;
      readonly imports: string[];
    }
  | { readonly type: "Pause"; readonly duration: number }
  /** One of a component's own animations, like `graph.showBars()` */
  | { readonly type: "method"; readonly object: ObjectReference; readonly name: string };

/** One of a slide's builds, and whether it's a list of animations rather than only one. */
export interface BuildItem {
  readonly item: ListItem;
  readonly isList: boolean;
}

/** Where to put an animation. */
export type AnimationPlace =
  /** In a build of its own, after another one or at the start */
  | { readonly type: "build"; readonly after: ListItem | null }
  /** At the same time as others, after one of them or at the end */
  | { readonly type: "part"; readonly build: BuildItem; readonly after: ListItem | null };

/** A component's function that returns an animation, or a list of them. */
/** An object's own animation, or a behavior that a library or the presentation has for it. */
export interface AnimationMethod {
  /** Like `grow` for `chart.grow()` */
  readonly name: string;
  readonly description: string;
  /** Where it comes from, like a library name, or null if it's the object's own */
  readonly library: string | null;
}

export interface HistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Whether any files changed */
  readonly didChange: boolean;
  /** Anything worth knowing about what changed */
  readonly note?: string;
}

/** An AI coding agent that people can install on their computer. */
export interface AgentInfo {
  readonly id: string;
  readonly name: string;
  /**
   * Where it keeps its settings and sign-in unless another directory is chosen, or null if it
   * isn't installed
   */
  readonly defaultConfigDirectory: string | null;
  /** What it says about itself, or null if it doesn't */
  readonly details: AgentDetails | null;
  /**
   * Why commands can't be turned on or off, if they can't, like an agent whose sandbox isn't
   * available, since commands only run where they're kept apart
   */
  readonly commandsNote: string | null;
  /** What it calls the accounts that people sign in to it with, if it has any */
  readonly accountName: string | null;
  /** The API key that it can use instead, if it can use one */
  readonly apiKey: ApiKeyInfo | null;
  /** Why it can't be used, if it can't */
  readonly problem: string | null;
  /** Whether it's on this computer, since agents that people install are listed either way */
  readonly isInstalled: boolean;
}

/** Whose API a key is for. */
export type ApiKeyProvider = "anthropic" | "openai";

export const PROVIDER_NAMES: Readonly<Record<ApiKeyProvider, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
};

/** What the editor shows about an API key, which never includes the key itself. */
export interface ApiKeyInfo {
  readonly provider: ApiKeyProvider;
  /** The last few characters of the key that's saved, or null if there isn't one */
  readonly ending: string | null;
  /** The environment variable that a key is used from when none is saved, if it's set */
  readonly variable: string | null;
  /** Where saved keys are kept, like "the macOS keychain" */
  readonly storage: string;
}

export interface AgentDetails {
  /** Who's signed in, if anyone is */
  readonly account: string | null;
  readonly models: AgentModel[];
}

export interface AgentModel {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly efforts: string[];
  /** Whether this is an older model, or something else that most people won't choose */
  readonly isMinor: boolean;
}

/** Identifies a conversation, along with where the agent saved it. */
export interface AgentConversation {
  readonly id: string;
  readonly configDirectory: string;
}

export interface AgentRequest {
  readonly agent: string;
  readonly prompt: string;
  readonly model: string;
  readonly effort: string;
  /** An earlier conversation to continue */
  readonly conversation: AgentConversation | null;
  /** Descriptions of what's on the screen, which say where the code for it is */
  readonly view: {
    readonly slide: string;
    readonly build: string;
    readonly selection: string | null;
    /** Anything that's happened since the conversation's last turn */
    readonly news: string[];
    /** Part of the slide that the person pointed to, if they did */
    readonly area: string | null;
  };
  /** A picture of the slide, as a PNG in base 64 */
  readonly image: string | null;
  /** Images that the person added to their message */
  readonly attachments: Attachment[];
  /** Whether libraries can be changed */
  readonly canEditSharedCode: boolean;
}

/** A file in the presentation's public folder, like an image or a 3D model. */
export interface PublicFile {
  /** Relative to the public folder, which is how objects refer to it */
  readonly name: string;
  /** In bytes */
  readonly size: number;
  /** Whether any code mentions it */
  readonly isUsed: boolean;
}

/** A color or font in a theme. */
export interface ThemeValue {
  /** The names that lead to it, like ["Color", "PRIMARY"] */
  readonly path: string[];
  readonly start: number;
  readonly end: number;
  readonly code: string;
  readonly color: { red: number; green: number; blue: number; alpha: number } | null;
  readonly font: string | null;
}

/** Colors and fonts that are kept together in a constant. */
export interface ThemeGroup {
  readonly file: string;
  readonly displayPath: string;
  /** The constant's name, or empty for colors that are each their own constant */
  readonly name: string;
  readonly values: ThemeValue[];
  readonly isEditable: boolean;
  /** Whether it's in a library, which other presentations may use too */
  readonly isLibrary: boolean;
}

export type ExportKind = "pdf" | "powerpoint" | "images" | "notes";

/** Packages that exports need, which presentations only install if they export */
export const EXPORT_PACKAGES = ["skia-canvas", "pptxgenjs"] as const;
export type ExportPackage = (typeof EXPORT_PACKAGES)[number];

/** Packages that features need, which presentations only install if they use them */
export const FEATURE_PACKAGES = {
  equations: ["@mathjax/src", "@mathjax/mathjax-newcm-font"],
  models: ["three"],
} as const;
export type Feature = keyof typeof FEATURE_PACKAGES;

/** Packages that the editor can install for features that presentations only sometimes use */
export type OptionalPackage = ExportPackage | (typeof FEATURE_PACKAGES)[Feature][number];

/**
 * A module that loads the presentation's own copy of Presenter.js 3D, for adding the first 3D
 * model to a presentation that doesn't use it yet, and the URL that the presentation imports it at.
 */
export const THREE_MODULE = "virtual:presenter-editor-three";
export const THREE_MODULE_URL = `/@id/__x00__${THREE_MODULE}`;

/**
 * A module that gives the editor the presentation's own copy of Presenter.js, which can be another
 * version than the editor was made with, and the URL that the presentation's page loads it from.
 */
export const LIBRARY_MODULE = "virtual:presenter-editor-library";
export const LIBRARY_MODULE_URL = `/@id/__x00__${LIBRARY_MODULE}`;

/** Packages that a feature needs and the presentation doesn't have, and how to install them. */
export interface MissingPackages {
  readonly packages: OptionalPackage[];
  /** The command to run in the presentation's folder */
  readonly command: string;
}

export interface CodeFile {
  readonly file: string;
  readonly displayPath: string;
  readonly code: string;
  readonly isEditable: boolean;
}

export type CodeSaveResult =
  | { readonly history: HistoryState; readonly error: null }
  /** Where the code stops making sense, which is from 1 */
  | { readonly history: null; readonly error: string; readonly line: number | null };

/** An image added to a message. */
export interface Attachment {
  readonly name: string;
  readonly mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  /** In base 64 */
  readonly data: string;
}

/** How a file changed, with what was in it before and after. */
export interface TurnChange {
  /** Relative to the project */
  readonly file: string;
  /** Null if there wasn't a file */
  readonly before: string | null;
  readonly after: string | null;
  /** How the contents are written, which is base 64 for anything that isn't text */
  readonly encoding: "utf8" | "base64";
}

/** How much of a file a turn changed, which is kept after its contents are forgotten. */
export interface ChangedFile {
  /** Relative to the project */
  readonly file: string;
  /** "Added", "Removed", or "Changed" for a file whose lines aren't counted */
  readonly label: string | null;
  readonly added: number;
  readonly removed: number;
}

/** A message to an agent, and what came of it, as it's saved. */
export interface SavedTurn {
  readonly prompt: string;
  /** What was on the screen, like "Slide 3 · Text" */
  readonly place: string;
  readonly reply: string;
  readonly status: string;
  /** What changed, which is only kept for the last turns that changed anything */
  readonly changes: TurnChange[];
  /** Changes to settings files that were taken away, which are kept as long as the others */
  readonly putBack?: TurnChange[];
  readonly files: ChangedFile[];
  readonly isUndone: boolean;
  /** Small pictures of the slide before and after, as data URLs, kept along with the changes */
  readonly before: string | null;
  readonly after: string | null;
  readonly time: number;
}

/** A conversation with an agent, as it's saved. */
export interface SavedConversation {
  readonly id: string;
  readonly title: string;
  readonly agent: string;
  readonly reference: AgentConversation | null;
  readonly created: number;
  readonly turns: SavedTurn[];
}

/** A slide that the page drew for an agent, as a PNG in base 64, or why it couldn't. */
export interface SlidePicture {
  readonly id: string;
  readonly image: string | null;
  readonly error: string | null;
}

/** Something that happens while an agent works, which are sent as lines of JSON. */
export type AgentEvent =
  | { readonly type: "conversation"; readonly conversation: AgentConversation }
  | { readonly type: "text"; readonly text: string }
  /** What an agent has started to do, with the command that it's running, if it is */
  | { readonly type: "activity"; readonly text: string; readonly detail?: string }
  /**
   * Asks the page to draw a slide for the agent, from 1, at a build or at its end if that's null,
   * once it has loaded files that changed at the time given. It answers with `submitPicture`.
   */
  | {
      readonly type: "picture";
      readonly id: string;
      readonly slide: number;
      readonly build: number | null;
      readonly changedAt: number;
    }
  /** Always the last event */
  | {
      readonly type: "finish";
      readonly history: HistoryState;
      /** The files that changed, relative to the project */
      readonly files: string[];
      readonly changes: TurnChange[];
      /** Changes to settings files that were taken away, which could have been the person's */
      readonly putBack: TurnChange[];
      readonly error: string | null;
      /** What else the person should know, like files that were put back */
      readonly notes: string[];
    };

type Result<T> = T | Promise<T>;

export interface Api {
  inspect(request: { sites: SiteId[] }): (SiteInfo | null)[];
  trace(request: { requests: TraceRequest[] }): Record<string, PropertyTrace>[];
  /** Returns the presentations that use something from a library. */
  getUsers(request: { module: ModuleKey; name: string }): string[];
  edit(request: {
    changes: Change[];
    /** Whether to undo this along with the edit before it */
    isAmending: boolean;
  }): Result<HistoryState>;
  /** Makes changes to the code as it was before the last edit, in place of that edit. */
  replaceEdit(request: { changes: Change[] }): Result<HistoryState>;

  getComponents(request: Record<string, never>): Component[];
  /** Returns how to configure the components that some calls create. */
  getComponentCalls(request: { sites: SiteId[] }): ComponentCall[];
  /**
   * Chooses the call that a slide's own objects and animations go in, from the calls that return
   * it, innermost first, along with how many times each one ran.
   */
  findSlideCall(request: { calls: { site: SiteId; count: number }[] }): { site: SiteId | null };
  setOption(request: { site: SiteId; path: OptionPath; value: OptionValue }): Result<HistoryState>;
  /**
   * Adds a part of a 3D model to the ones that can be changed and animated, as a `ThreeModelNode` in
   * the `nodes` of the call that creates the model. It's found by its `path`, like "Body/Cube", if
   * other parts have the same name, and by its name otherwise.
   */
  addModelNode(request: { site: SiteId; name: string; path?: string }): Result<HistoryState>;

  /** Adds an object to the slide that a call creates. */
  addObject(request: {
    slide: SiteId;
    component: string;
    placement: Placement;
  }): Result<HistoryState>;
  addImage(request: {
    slide: SiteId;
    /** The file's name, or where it is in the public folder if it's already there */
    name: string;
    /**
     * The file's contents, sent to `UPLOAD_PATH`, or null to use one that's already in the public
     * folder. A new file is only saved if the public folder doesn't already have the same one.
     */
    upload: string | null;
    placement: Placement;
  }): Result<HistoryState>;
  /**
   * Adds a 3D scene with a model from a .glb file in it, whose camera looks at the middle of the
   * scene from a little above. A new file goes in the public folder's models folder.
   */
  addSceneWithModel(request: {
    slide: SiteId;
    /** The file's name, or where it is in the public folder if it's already there */
    name: string;
    /** As for `addImage` */
    upload: string | null;
    placement: Placement;
    model: ModelPlacement;
    /** Where the bottom of the model is, which is where its shadow falls */
    floorY: number;
  }): Result<HistoryState>;
  /** Adds a model from a .glb file to a 3D scene, after the scene's other objects. */
  addModelToScene(request: {
    /** The call that creates the scene */
    scene: SiteId;
    name: string;
    upload: string | null;
    model: ModelPlacement;
  }): Result<HistoryState>;
  /**
   * Sets the presentation's audio to a file, as the `soundtrack` of the call that creates the
   * presentation, in place of any it has already. A new file goes in the public folder's audio
   * folder.
   */
  setSoundtrack(request: { site: SiteId; name: string; upload: string }): Result<HistoryState>;
  /**
   * Adds copies of objects in front of them. Each can come with changes to its code to make to the
   * copy instead, which are left out if the code isn't part of what's copied.
   */
  duplicateObjects(request: {
    objects: { item: ListItem; changes: Change[] }[];
  }): Result<HistoryState>;
  /** Returns code for objects that can be pasted on other slides. */
  copyObjects(request: { items: ListItem[] }): Result<Clip[]>;
  /** Adds objects that were copied to the slide that a call creates. */
  pasteObjects(request: { slide: SiteId; clips: Clip[] }): Result<HistoryState>;

  /** Adds a slide after another one, which is empty unless there's a component to create it. */
  addSlide(request: {
    after: ListItem;
    component: string | null;
    title: string;
    /**
     * Gives the slide a duration and one build that plays straight away, for presentations that are
     * videos, in milliseconds, or null for an ordinary slide.
     */
    duration?: number | null;
  }): Result<HistoryState>;
  duplicateSlide(request: { item: ListItem }): Result<HistoryState>;

  /** Removes objects, or slides from the presentation's list of them if `areSlides` is true. */
  removeItems(request: { items: ListItem[]; areSlides: boolean }): Result<HistoryState>;
  moveItem(request: { item: ListItem; index: number }): Result<HistoryState>;
  /**
   * Moves items in the same list next to each other, in the order that they're in, as one step.
   * The first one ends up at `index` in the new order, as with `moveItem`.
   */
  moveItems(request: { items: ListItem[]; index: number }): Result<HistoryState>;
  /** Puts objects that are in the same list into a group */
  groupItems(request: { items: ListItem[] }): Result<HistoryState>;
  ungroupItem(request: { item: ListItem }): Result<HistoryState>;
  /** The options that a group sets, with their names if they're all known */
  getGroupOptions(request: { item: ListItem }): { hasOptions: boolean; names: string[] };
  /** The name of the variable that an object is kept in, if it can be renamed */
  getItemName(request: { item: ListItem }): { name: string | null };
  renameItem(request: { item: ListItem; name: string }): Result<HistoryState>;

  /** Returns the animations that an object's component has for it. */
  getAnimationMethods(request: { slide: SiteId; object: ObjectReference }): AnimationMethod[];
  addAnimation(request: {
    slide: SiteId;
    animation: NewAnimation;
    place: AnimationPlace;
    /** Anything else to change, like hiding an object that's going to fade in */
    changes: Change[];
    /**
     * How long the animation waits to start, in milliseconds, which replaces any delay that it
     * copies from another animation. Pauses don't have delays, and other functions that return
     * animations only have them if they take a `delay` option.
     */
    delay?: number;
  }): Result<HistoryState>;
  /** Moves a build's animations, or only one part of it. */
  moveAnimation(request: {
    slide: SiteId;
    build: BuildItem;
    part: ListItem | null;
    place: AnimationPlace;
  }): Result<HistoryState>;
  /** Removes animations, each a whole build or only one part of it. */
  removeAnimations(request: {
    animations: { build: BuildItem; part: ListItem | null }[];
    changes: Change[];
  }): Result<HistoryState>;
  /** Changes an option like `duration`, given code for its value. */
  setAnimationOption(request: {
    site: SiteId;
    key: string;
    text: string;
    imports: string[];
  }): Result<HistoryState>;
  /**
   * Changes how an animation changes text or an equation, by which of Presenter.js's interpolators
   * for them is in its `interpolators`, or none of them for the usual way.
   */
  setContentInterpolator(request: {
    site: SiteId;
    interpolator: ContentInterpolatorName | null;
  }): Result<HistoryState>;

  getSettings(request: Record<string, never>): SettingsFiles;
  /** The editor's version, and the version of Presenter.js the presentation has installed */
  getVersions(request: Record<string, never>): { editor: string; presenter: string | null };
  changeSettings(request: {
    scope: SettingsScope;
    changes: SettingsChanges;
  }): Result<SettingsFiles>;

  /** Returns a file's code, to show and edit next to the slide */
  readCode(request: { file: string }): Result<CodeFile>;
  /** Saves code that's been edited, unless the file has changed or the code can't be read */
  saveCode(request: { file: string; before: string; code: string }): Result<CodeSaveResult>;

  getImages(request: Record<string, never>): PublicFile[];
  /** Lists the .glb 3D models in the public folder */
  getModels(request: Record<string, never>): PublicFile[];
  getTheme(request: Record<string, never>): ThemeGroup[];
  setThemeValue(request: { file: string; value: ThemeValue; text: string }): Result<HistoryState>;
  /** Returns the file that it's exported to, or the packages to install first */
  exportDeck(request: {
    kind: ExportKind;
  }): Result<{ file: string } | { missing: MissingPackages }>;
  /** Installs packages that exports or equations need in the presentation */
  installPackages(request: { packages: OptionalPackage[] }): Result<null>;
  /** Returns the packages that equations need which the presentation doesn't have, if any */
  /** Returns the packages that a feature needs which the presentation doesn't have, if any */
  getMissingPackages(request: { feature: Feature }): MissingPackages | null;
  /** Shows a file in the system's file browser */
  revealFile(request: { file: string }): null;

  getAgents(request: Record<string, never>): Result<AgentInfo[]>;
  /** Saves an API key for every presentation, outside of the settings, where only agents use it. */
  setApiKey(request: { provider: ApiKeyProvider; key: string }): Result<null>;
  removeApiKey(request: { provider: ApiKeyProvider }): Result<null>;
  /** Puts files back to how they were before an agent changed them, if nothing's changed since. */
  revertChanges(request: { changes: TurnChange[] }): Result<HistoryState>;
  getConversations(request: Record<string, never>): Result<SavedConversation[]>;
  saveConversation(request: { conversation: SavedConversation }): Result<null>;
  /** Answers an agent's request to see a slide. */
  submitPicture(request: SlidePicture): Result<null>;
  deleteConversation(request: { id: string }): Result<null>;
  /** Stops the agent that's running, which still finishes and keeps what it's changed. */
  stopAgent(request: Record<string, never>): null;

  undo(request: Record<string, never>): HistoryState;
  redo(request: Record<string, never>): HistoryState;
  /** Says whether there's anything to undo, for a page that has just opened */
  getHistory(request: Record<string, never>): HistoryState;
}
