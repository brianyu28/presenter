import type { ArrayExpression, CallExpression } from "@babel/types";
import MagicString from "magic-string";

import { Change, HistoryState, ListItem, SiteId } from "../shared/protocol";
import { Located, withoutTypes } from "./ast";
import { findBinding, getName } from "./bindings";
import { applyChanges } from "./codeEdits";
import { getStartWithComments } from "./comments";
import { EditorError, StaleCodeError } from "./EditorError";
import { ImportEditor } from "./ImportEditor";
import { insertIntoList } from "./listEdits";
import { isPresenterCall, PRESENTER, SLIDE_LISTS, SlideListKey } from "./presenterApi";
import { getAncestors } from "./scopes";
import { FileChange, SourceEditor } from "./SourceEditor";
import { SourceFiles } from "./SourceFiles";
import { getCalleeName, SourceModule, SourceModules } from "./SourceModules";

/** A change to one of a presentation's files, put together from any number of smaller ones. */
export interface Draft {
  readonly module: SourceModule;
  readonly output: MagicString;
  readonly imports: ImportEditor;
}

export interface FoundListItem {
  readonly module: SourceModule;
  readonly list: Located<ArrayExpression>;
  readonly elements: Located[];
  readonly element: Located;
}

/** Finds the code for slides and what's on them, and puts together changes to it. */
export class SlideCode {
  constructor(
    private readonly modules: SourceModules,
    private readonly files: SourceFiles,
    private readonly editor: SourceEditor,
  ) {}

  getCall(site: SiteId): { module: SourceModule; call: Located<CallExpression> } {
    const found = this.modules.getCall(site);
    if (found === null) {
      throw new StaleCodeError();
    }
    return found;
  }

  getItem({ index, list: site }: ListItem): FoundListItem {
    const found = this.modules.getList(site);
    const elements = found?.list.elements as Located[] | undefined;
    const element = elements?.[index];
    if (!found || !elements || !element) {
      throw new StaleCodeError();
    }
    return { ...found, elements, element };
  }

  createDraft(module: SourceModule): Draft {
    if (!this.files.isEditable(module.file)) {
      throw new EditorError("This code is in a library that can't be edited here.");
    }
    return { module, output: new MagicString(module.code), imports: new ImportEditor(module) };
  }

  /** Writes a draft, along with any other changes to make in the same step. */
  apply(
    draft: Draft,
    otherFiles: FileChange[] = [],
    changes: Change[] = [],
  ): Promise<HistoryState> {
    const drafts = new Map([[draft.module.key, draft]]);
    for (const key of new Set(changes.map((change) => change.module))) {
      const module = this.modules.getModule(key);
      if (module === null) {
        throw new StaleCodeError();
      }
      const { imports, output } = drafts.get(key) ?? this.createDraft(module);
      drafts.set(key, { module, imports, output });
      applyChanges(
        output,
        imports,
        module,
        changes.filter((change) => change.module === key),
      );
    }
    const edits = Array.from(drafts.values(), ({ imports, module, output }) => {
      imports.apply(output);
      const { code: before, file } = module;
      return { module, file, before, after: output.toString() };
    });
    return this.editor.applyEdits([...edits, ...otherFiles]);
  }

  /** Finds a list that's given to a slide, or where to put one, given the call that creates it. */
  findList(
    module: SourceModule,
    call: Located<CallExpression>,
    key: SlideListKey,
  ): { list: Located<ArrayExpression> | null; statement: Located } {
    for (const argument of call.arguments as Located[]) {
      const props = withoutTypes(argument);
      if (props.type !== "ObjectExpression") {
        continue;
      }
      for (const property of props.properties) {
        if (property.type === "ObjectProperty" && getName(property.key) === SLIDE_LISTS[key]) {
          let value = withoutTypes(property.value);
          if (value.type === "Identifier") {
            const binding = findBinding(this.modules, module, value, value.name);
            if (binding.type === "constant" && binding.module === module) {
              value = withoutTypes(binding.node);
            }
          }
          if (value.type === "ArrayExpression") {
            return { list: value, statement: getStatement(module, value) };
          }
          throw new EditorError(
            `This slide's ${key} are calculated, so more can only be added in the code.`,
          );
        }
      }
    }
    const name = getCalleeName(call.callee);
    const isSlide = isPresenterCall(module, call, PRESENTER.slide);
    const [props] = call.arguments as Located[];
    const options = props && withoutTypes(props);
    if (
      isSlide &&
      options !== undefined &&
      (options.type !== "ObjectExpression" ||
        options.properties.some(({ type }) => type === "SpreadElement"))
    ) {
      throw new EditorError(
        `This slide's options come from somewhere else in the code, so its ${key} can only be changed there.`,
      );
    }
    if (!isSlide) {
      throw new EditorError(
        key === "objects"
          ? `Everything on this slide comes from ${name}. Add objects to a blank slide instead.`
          : `This slide comes from ${name}, so its animations can only be changed in the code.`,
      );
    }
    return { list: null, statement: getStatement(module, call) };
  }
}

/** Adds a property to what's given to a slide. */
export function addSlideProperty(
  { module, output }: Draft,
  call: Located<CallExpression>,
  property: string,
): void {
  const props = call.arguments[0] as Located | undefined;
  if (props === undefined) {
    output.appendLeft(call.end - 1, `{ ${property} }`);
  } else {
    const { properties } = withoutTypes(props) as { properties?: Located[] };
    insertIntoList(output, module.code, properties ?? [], [property], props.start + 1);
  }
}

/** Returns the innermost statement that a node is in. */
export function getStatement(module: SourceModule, node: Located): Located {
  const ancestors = getAncestors(module, node) as Located[];
  const index = ancestors.findLastIndex(
    (_, position) =>
      position > 0 && ["Program", "BlockStatement"].includes(ancestors[position - 1]!.type),
  );
  return ancestors[index]!;
}

/** Returns where a statement starts, including the comments about it. */
export function getStatementStart({ code }: SourceModule, statement: Located): number {
  return getStartWithComments(code, statement);
}

export function getMostCommon<T>(values: T[]): T | null {
  const counts = new Map<T, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const [first] = [...counts].sort(([, a], [, b]) => b - a);
  return first?.[0] ?? null;
}
