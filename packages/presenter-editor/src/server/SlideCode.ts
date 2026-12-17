import type {
  ArrayExpression,
  ArrowFunctionExpression,
  CallExpression,
  FunctionDeclaration,
  FunctionExpression,
  ObjectExpression,
} from "@babel/types";
import MagicString from "magic-string";

import { Change, HistoryState, ListItem, SiteId } from "../shared/protocol";
import { Located, walk, withoutTypes } from "./ast";
import { findBinding, getName } from "./bindings";
import { applyChanges } from "./codeEdits";
import { getStartWithComments } from "./comments";
import { ComponentCatalog } from "./ComponentCatalog";
import { EditorError, StaleCodeError } from "./EditorError";
import { ImportEditor } from "./ImportEditor";
import { insertIntoList } from "./listEdits";
import { getUnusedName } from "./names";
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

/** A function that creates slides, which could be changed to take more for each one. */
type SlideFunction = FunctionDeclaration | FunctionExpression | ArrowFunctionExpression;

/** Where a slide's own objects and animations go in the call that creates it. */
type SlideShape =
  /** In an argument of the call, which is an object if it's there */
  | { readonly type: "argument"; readonly index: number; readonly fillers: string[] }
  /** In a new argument, after changing the function that creates the slide to take one */
  | {
      readonly type: "convert";
      readonly module: SourceModule;
      readonly template: Located<SlideFunction>;
      readonly fillers: string[];
    }
  /** In a call to `extendSlide` around the call */
  | { readonly type: "wrap" }
  | { readonly type: "none"; readonly reason: (key: SlideListKey | null) => string };

/** Finds the code for slides and what's on them, and puts together changes to it. */
export class SlideCode {
  /** Changes to other files that go along with a draft, like a template that it changes */
  private readonly relatedDrafts = new WeakMap<Draft, Draft[]>();

  constructor(
    private readonly modules: SourceModules,
    private readonly files: SourceFiles,
    private readonly editor: SourceEditor,
    private readonly catalog: ComponentCatalog,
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
    for (const related of this.relatedDrafts.get(draft) ?? []) {
      drafts.set(related.module.key, related);
    }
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

  /**
   * Chooses which of the calls that return a slide its own objects and animations go in, given
   * the calls from innermost to outermost and how many times each one ran. A template that makes
   * more than one slide takes what's added to one of them where it's used, not in the template.
   */
  findSlideCall(calls: { site: SiteId; count: number }[]): SiteId | null {
    for (let index = calls.length - 1; index >= 0; index--) {
      const found = this.modules.getCall(calls[index]!.site);
      if (found === null) {
        continue;
      }
      const shape = this.getShape(found.module, found.call);
      const inner = calls.slice(0, index);
      // A function with inputs is a template, even if only one slide uses it so far
      const isTemplate =
        (shape.type === "convert" && shape.template.params.length > 0) ||
        ((shape.type === "convert" || shape.type === "wrap") &&
          (inner.length === 0 || inner.some(({ count }) => count > 1)));
      if (shape.type === "argument" || isTemplate) {
        return calls[index]!.site;
      }
    }
    return calls[0]?.site ?? null;
  }

  /** Finds a list that's given to a slide, or where to put one, given the call that creates it. */
  findList(
    module: SourceModule,
    call: Located<CallExpression>,
    key: SlideListKey,
  ): { list: Located<ArrayExpression> | null; statement: Located } {
    const shape = this.getShape(module, call);
    if (shape.type === "none") {
      throw new EditorError(shape.reason(key));
    }
    const props = shape.type === "argument" ? getObjectArgument(call, shape.index) : null;
    const property = props?.properties.findLast(
      (candidate) =>
        candidate.type === "ObjectProperty" && getName(candidate.key) === SLIDE_LISTS[key],
    );
    if (property?.type === "ObjectProperty") {
      let value = withoutTypes(property.value as Located);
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
    if (props?.properties.some(({ type }) => type === "SpreadElement")) {
      throw new EditorError(getElsewhereReason(key));
    }
    return { list: null, statement: getStatement(module, call) };
  }

  /** Returns the options that a slide's own objects and animations are in, if it has them. */
  getSlideProps(
    module: SourceModule,
    call: Located<CallExpression>,
  ): Located<ObjectExpression> | null {
    const shape = this.getShape(module, call);
    return shape.type === "argument" ? getObjectArgument(call, shape.index) : null;
  }

  /**
   * Adds a property to what's given to a slide, like `objects: […]`. A function that creates
   * slides but doesn't take more for each one is changed so that it does, if it's in the
   * presentation, and otherwise the slide is passed to `extendSlide`.
   */
  addSlideProperty(draft: Draft, call: Located<CallExpression>, property: string): void {
    const { module, output } = draft;
    const shape = this.getShape(module, call);
    if (shape.type === "none") {
      throw new EditorError(shape.reason(null));
    }
    if (
      (shape.type === "wrap" || shape.type === "convert") &&
      !this.catalog.hasPresenterExport(PRESENTER.extendSlide)
    ) {
      throw new EditorError(
        `Adding to a slide from ${getCalleeName(call.callee)} needs Presenter.js 0.13.0 or later, which has extendSlide.`,
      );
    }
    if (shape.type === "wrap") {
      const extendSlide = draft.imports.add(PRESENTER.package, PRESENTER.extendSlide);
      output.appendRight(call.start, `${extendSlide}(`);
      output.prependLeft(call.end, `, { ${property} })`);
      return;
    }
    if (shape.type === "convert") {
      this.makeExtendable(draft, shape.module, shape.template);
    }
    const index = shape.type === "argument" ? shape.index : shape.template.params.length;
    const args = call.arguments as Located[];
    const props = args[index];
    if (props !== undefined) {
      const { properties } = withoutTypes(props) as { properties?: Located[] };
      insertIntoList(output, module.code, properties ?? [], [property], props.start + 1);
      return;
    }
    const fillers = shape.fillers.slice(args.length, index);
    const texts = [...fillers, `{ ${property} }`];
    if (args.length === 0) {
      output.appendLeft(call.end - 1, texts.join(", "));
    } else {
      output.appendLeft(args.at(-1)!.end, `, ${texts.join(", ")}`);
    }
  }

  /** Works out where a slide's own objects and animations go in the call that creates it. */
  private getShape(module: SourceModule, call: Located<CallExpression>): SlideShape {
    const name = getCalleeName(call.callee);
    if (isPresenterCall(module, call, PRESENTER.slide)) {
      return isObjectArgument(call, 0)
        ? { type: "argument", index: 0, fillers: [] }
        : { type: "none", reason: getElsewhereReason };
    }
    const found = this.catalog.getSlideCall(module.file, call.start, call.end);
    if (found !== null && found.extension !== null) {
      return isObjectArgument(call, found.extension)
        ? { type: "argument", index: found.extension, fillers: found.fillers }
        : { type: "none", reason: getElsewhereReason };
    }
    if (found === null || found.takesSlide) {
      return {
        type: "none",
        reason: (key) =>
          key === "objects"
            ? `Everything on this slide comes from ${name}. Add objects to a blank slide instead.`
            : `This slide comes from ${name}, so it can only be changed in the code.`,
      };
    }
    const templateModule = found.template && this.modules.getModuleInFile(found.template.file);
    const template = templateModule && findFunction(templateModule, found.template!);
    return templateModule && template
      ? { type: "convert", module: templateModule, template, fillers: found.fillers }
      : { type: "wrap" };
  }

  /**
   * Changes a function that creates a slide so that it takes more for each slide, as in
   * `slide: Partial<Slide> = {}`, and passes that to `extendSlide` with what it returns.
   */
  private makeExtendable(
    draft: Draft,
    module: SourceModule,
    template: Located<SlideFunction>,
  ): void {
    let templateDraft = draft;
    if (module !== draft.module) {
      const related = this.relatedDrafts.get(draft) ?? [];
      this.relatedDrafts.set(draft, related);
      templateDraft = related.find((other) => other.module === module) ?? this.createDraft(module);
      if (!related.includes(templateDraft)) {
        related.push(templateDraft);
      }
    }
    const { imports, output } = templateDraft;
    const { code } = module;

    const name = getUnusedName(module, "slide", imports.addedNames);
    const slideType = /\.[cm]?tsx?$/.test(module.file)
      ? (findImportedName(module, PRESENTER.slide) ??
        imports.add(PRESENTER.package, PRESENTER.slide))
      : null;
    const parameter = slideType === null ? `${name} = {}` : `${name}: Partial<${slideType}> = {}`;
    const params = template.params as Located[];
    const last = params.at(-1);
    if (last === undefined) {
      const name = "id" in template ? (template.id as Located | null) : null;
      const from = (template.typeParameters as Located | null)?.end ?? name?.end ?? template.start;
      output.appendLeft(code.indexOf("(", from) + 1, parameter);
    } else if (
      template.type === "ArrowFunctionExpression" &&
      !code.slice(template.start, last.start).includes("(")
    ) {
      // Like `title => Slide(…)`, which needs parentheses for more than one parameter
      output.appendRight(last.start, "(");
      output.appendLeft(last.end, `, ${parameter})`);
    } else {
      output.appendLeft(last.end, `, ${parameter}`);
    }

    const extendSlide = imports.add(PRESENTER.package, PRESENTER.extendSlide);
    const wrap = (value: Located) => {
      output.appendRight(value.start, `${extendSlide}(`);
      output.prependLeft(value.end, `, ${name})`);
    };
    const body = template.body as Located;
    if (body.type !== "BlockStatement") {
      wrap(body);
      return;
    }
    walk(body, (node) => {
      if (
        node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression" ||
        node.type === "ClassBody"
      ) {
        return false;
      }
      if (node.type === "ReturnStatement" && node.argument) {
        wrap(node.argument as Located);
      }
      return true;
    });
  }
}

function getElsewhereReason(key: SlideListKey | null): string {
  return `This slide's options come from somewhere else in the code, so its ${key ?? "contents"} can only be changed there.`;
}

/** Whether an argument is an object written out in the call, or isn't there yet. */
function isObjectArgument(call: CallExpression, index: number): boolean {
  const argument = call.arguments[index] as Located | undefined;
  return argument === undefined || withoutTypes(argument).type === "ObjectExpression";
}

function getObjectArgument(call: CallExpression, index: number): Located<ObjectExpression> | null {
  const argument = call.arguments[index] as Located | undefined;
  const value = argument && withoutTypes(argument);
  return value?.type === "ObjectExpression" ? (value as Located<ObjectExpression>) : null;
}

/** Finds a function by where TypeScript says it is, which includes anything before it like `export`. */
function findFunction(
  module: SourceModule,
  { end, start }: { start: number; end: number },
): Located<SlideFunction> | null {
  let found: Located<SlideFunction> | null = null;
  walk(module.ast.program, (node) => {
    const { end: nodeEnd, start: nodeStart } = node as Located;
    if (found !== null || nodeEnd < end || nodeStart > end) {
      return false;
    }
    if (
      nodeEnd === end &&
      nodeStart >= start &&
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression")
    ) {
      found = node as Located<SlideFunction>;
      return false;
    }
    return true;
  });
  return found;
}

/** Returns what a file calls something that it imports from anywhere, like `Slide`. */
function findImportedName(module: SourceModule, importedName: string): string | null {
  for (const statement of module.ast.program.body) {
    if (statement.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers) {
        if (specifier.type === "ImportSpecifier" && getName(specifier.imported) === importedName) {
          return specifier.local.name;
        }
      }
    }
  }
  return null;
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
