/** Where the editor's page, scripts, and API are served from. */
export const EDITOR_PATH = "/__presenter-editor/";
export const TOKEN_HEADER = "x-presenter-editor-token";

/** Identifies a call in a particular version of a source file. */
export type SiteId = string;

/** A value that's written out in full in source code. */
export type StaticValue = string | number | boolean | null | StaticValue[];

export interface Range {
  readonly start: number;
  readonly end: number;
}

/** Source code for a value, described by how it could be edited. */
export type Expression = Range & { readonly text: string } & (
    | { readonly kind: "value"; readonly value: StaticValue }
    /** A call with numbers for arguments, like `position(0.5, 0.5)` */
    | {
        readonly kind: "helper";
        readonly site: SiteId;
        readonly args: (Range & { readonly value: number })[];
      }
    /** A name, like `LEFT` or `Theme.Color.RED` */
    | { readonly kind: "reference"; readonly definition: Definition | null }
    | { readonly kind: "other" }
  );

/** A constant at the top level of the same file. */
export interface Definition {
  readonly name: string;
  readonly expression: Expression;
  readonly useCount: number;
  readonly isExported: boolean;
}

/** Part of a call's arguments that could be where a property of an object comes from. */
export type Source =
  /** A property in an object, like `{ x: 100 }`. Nested objects are given by `path`. */
  | {
      readonly type: "property";
      readonly key: string;
      readonly path: string[];
      readonly expression: Expression;
    }
  /** A spread in an object, like `{ ...position(0.5, 0.5) }` */
  | { readonly type: "spread"; readonly path: string[]; readonly expression: Expression }
  /** A plain argument, like the content of `Text("Hello")` */
  | { readonly type: "argument"; readonly expression: Expression };

export interface SiteInfo extends Range {
  readonly id: SiteId;
  /** Absolute path */
  readonly file: string;
  /** Path to show, relative to the project */
  readonly displayPath: string;
  readonly line: number;
  readonly column: number;
  readonly callee: string;
  /** Whether the file belongs to the project, rather than to a library */
  readonly isEditable: boolean;
  readonly sources: Source[];
  /** Whether there's an object in the arguments that properties can be added to */
  readonly hasProperties: boolean;
  /** Nested objects, such as `groupProps`, that properties can be added to */
  readonly nestedObjects: string[];
}

/** A change to the file that contains a call. */
export type Change =
  | (Range & { readonly type: "replace"; readonly site: SiteId; readonly text: string })
  /** Adds properties to the object in a call's arguments, or to an object nested within it */
  | {
      readonly type: "add-properties";
      readonly site: SiteId;
      readonly path: string[];
      readonly properties: { readonly key: string; readonly text: string }[];
    }
  /** Imports a name from `presenter`, unless the file already imports it */
  | { readonly type: "import"; readonly site: SiteId; readonly name: string };

export interface HistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Whether any files changed */
  readonly didChange: boolean;
}

export interface Api {
  inspect(request: { sites: SiteId[] }): (SiteInfo | null)[];
  edit(request: { changes: Change[] }): HistoryState;
  undo(request: Record<string, never>): HistoryState;
  redo(request: Record<string, never>): HistoryState;
}
