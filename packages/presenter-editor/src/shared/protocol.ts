import { SettingsChanges, SettingsFiles, SettingsScope } from "./settings";

/** Where the editor's page, scripts, and API are served from. */
export const EDITOR_PATH = "/__presenter-editor/";
export const TOKEN_HEADER = "x-presenter-editor-token";
/** Where to send an `AgentRequest` */
export const AGENT_PATH = "api/runAgent";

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
  readonly numberCode: NumberCode;
} & (
    | { readonly kind: "value"; readonly value: StaticValue }
    /** A call that could only have numbers for arguments, like `position(0.5, LEFT)` */
    | {
        readonly kind: "helper";
        readonly site: SiteId;
        readonly args: (Range & { readonly numberCode: NumberCode })[];
      }
    | { readonly kind: "other" }
  );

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

export type OptionType =
  | { readonly kind: "string" | "text" | "number" | "boolean" | "color" | "other" }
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
  readonly value: StaticValue | ColorValue;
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
}

/** How to find an object in the code, so that an animation can refer to it. */
export interface ObjectReference {
  /** The calls that only created this object, and where it is in what each one returned */
  readonly calls: { readonly site: SiteId; readonly result: string }[];
  /** The code that put the object where it is, and which of the things from that code it is */
  readonly item: (ListItem & { readonly offset: number; readonly count: number }) | null;
}

/** Animations from Presenter.js that only need an object. */
export type SimpleAnimation = "FadeIn" | "FadeOut" | "Show" | "Hide";

export type NewAnimation =
  | { readonly type: SimpleAnimation; readonly object: ObjectReference }
  | {
      readonly type: "Animate";
      readonly object: ObjectReference;
      /** Code for what the object's properties change to */
      readonly properties: { readonly key: string; readonly text: string }[];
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
export interface AnimationMethod {
  readonly name: string;
  readonly description: string;
}

export interface HistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Whether any files changed */
  readonly didChange: boolean;
  /** Anything worth knowing about what changed */
  readonly note?: string;
}

/** An AI coding agent that's installed on this computer. */
export interface AgentInfo {
  readonly id: string;
  readonly name: string;
  /** Where it keeps its settings and sign-in unless another directory is chosen */
  readonly defaultConfigDirectory: string;
  /** What it says about itself, or null if it doesn't */
  readonly details: AgentDetails | null;
  /** Whether it can keep commands from affecting anything else on this computer */
  readonly canSandboxCommands: boolean;
  /** Why it can't be used, if it can't */
  readonly problem: string | null;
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
  };
  /** A picture of the slide, as a PNG in base 64 */
  readonly image: string | null;
  /** Whether libraries can be changed */
  readonly canEditTemplates: boolean;
}

/** Something that happens while an agent works, which are sent as lines of JSON. */
export type AgentEvent =
  | { readonly type: "conversation"; readonly conversation: AgentConversation }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "activity"; readonly text: string }
  /** Always the last event */
  | {
      readonly type: "finish";
      readonly history: HistoryState;
      /** The files that changed, relative to the project */
      readonly files: string[];
      readonly error: string | null;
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
  setOption(request: {
    site: SiteId;
    path: OptionPath;
    value: StaticValue | ColorValue;
  }): Result<HistoryState>;

  /** Adds an object to the slide that a call creates. */
  addObject(request: {
    slide: SiteId;
    component: string;
    placement: Placement;
  }): Result<HistoryState>;
  addImage(request: {
    slide: SiteId;
    name: string;
    /** The image's contents in base 64 */
    data: string;
    placement: Placement;
  }): Result<HistoryState>;
  duplicateObject(request: { item: ListItem }): Result<HistoryState>;

  /** Adds a slide after another one, which is empty unless there's a component to create it. */
  addSlide(request: {
    after: ListItem;
    component: string | null;
    title: string;
  }): Result<HistoryState>;
  duplicateSlide(request: { item: ListItem }): Result<HistoryState>;

  removeItem(request: { item: ListItem }): Result<HistoryState>;
  moveItem(request: { item: ListItem; index: number }): Result<HistoryState>;

  /** Returns the animations that an object's component has for it. */
  getAnimationMethods(request: { slide: SiteId; object: ObjectReference }): AnimationMethod[];
  addAnimation(request: {
    slide: SiteId;
    animation: NewAnimation;
    place: AnimationPlace;
    /** Anything else to change, like hiding an object that's going to fade in */
    changes: Change[];
  }): Result<HistoryState>;
  /** Moves a build's animations, or only one part of it. */
  moveAnimation(request: {
    slide: SiteId;
    build: BuildItem;
    part: ListItem | null;
    place: AnimationPlace;
  }): Result<HistoryState>;
  removeAnimation(request: {
    build: BuildItem;
    part: ListItem | null;
    changes: Change[];
  }): Result<HistoryState>;
  /** Changes an option like `duration`, given code for its value. */
  setAnimationOption(request: {
    site: SiteId;
    key: string;
    text: string;
    imports: string[];
  }): Result<HistoryState>;

  getSettings(request: Record<string, never>): SettingsFiles;
  changeSettings(request: { scope: SettingsScope; changes: SettingsChanges }): SettingsFiles;

  getAgents(request: Record<string, never>): Result<AgentInfo[]>;
  /** Stops the agent that's running, which still finishes and keeps what it's changed. */
  stopAgent(request: Record<string, never>): null;

  undo(request: Record<string, never>): HistoryState;
  redo(request: Record<string, never>): HistoryState;
}
