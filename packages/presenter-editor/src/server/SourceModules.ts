import type { ArrayExpression, CallExpression, File } from "@babel/types";
import { createHash } from "crypto";
import MagicString from "magic-string";

import { ListSite, ModuleKey, SiteId } from "../shared/protocol";
import { Located, Node, parseSource, walk, withoutTypes } from "./ast";
import { normalizePath } from "./fileSystem";
import { PRESENTER } from "./presenterApi";

export interface SourceModule {
  readonly key: string;
  readonly file: string;
  readonly code: string;
  readonly ast: File;
  /** Calls that are traced, which sites refer to by index */
  readonly calls: Located<CallExpression>[];
  /** Lists that could have objects, slides, or animations in them */
  readonly lists: Located<ArrayExpression>[];
  /** The files that the module imports, by how it refers to them */
  readonly imports: ReadonlyMap<string, string>;
}

const RUNTIME = "__presenterEditor";
const MAX_HELPER_ARGUMENTS = 2;

/** The source files that make up a presentation, as they were when they were last loaded. */
export class SourceModules {
  private readonly modules = new Map<string, SourceModule>();
  private readonly byFile = new Map<string, SourceModule>();

  /**
   * Returns code that behaves the same way, but also reports every call that it makes. Each call
   * `f(x)` becomes `trace.end(id, trace.start(id), f(x))`, so that when an object is created, the
   * calls in progress say where it came from. If `shouldTraceLists` is set, then lists `[a, ...b]`
   * also become `trace.list(id, [[a], [...b]], parent)`, to say which of their elements added each
   * object. The parent is the list that it's directly inside of, if it's in one.
   */
  async instrument(
    id: string,
    code: string,
    shouldTraceLists: boolean,
    resolveImport: (source: string) => Promise<string | null>,
  ) {
    // Vite's ids use `/` even on Windows, so they're changed to match paths from everything else
    const file = normalizePath(id);
    const ast = parseSource(code, file);
    const imports = new Map<string, string>();
    for (const statement of ast.program.body) {
      if ("source" in statement && statement.source) {
        const importedFile = await resolveImport(statement.source.value);
        if (importedFile !== null) {
          imports.set(statement.source.value, normalizePath(importedFile));
        }
      }
    }

    const key = createHash("sha256")
      .update(file)
      .update("\0")
      .update(code)
      .digest("hex")
      .slice(0, 12);
    const calls: SourceModule["calls"] = [];
    const lists: SourceModule["lists"] = [];
    const parentSites = new Map<Node, ListSite>();
    const output = new MagicString(code);

    // Functions can be called before their module runs if modules import each other, so this only
    // refers to a global
    walk(ast.program, (node, parent) => {
      const { start, end } = node as Located;
      if (node.type === "NewExpression" && getCalleeName(node.callee) === PRESENTER.renderer) {
        output.appendRight(start, `${RUNTIME}.addRenderer(`).prependLeft(end, ")");
      }
      if (node.type === "CallExpression" && isTraceable(node, parent)) {
        const site = `"${getSiteId(key, calls.push(node as Located<CallExpression>) - 1)}"`;
        output.appendRight(start, `${RUNTIME}.end(${site}, ${RUNTIME}.start(${site}), `);
        output.prependLeft(end, isHelperCall(node) ? `, ${getHelperArguments(node, code)})` : ")");
      }
      if (shouldTraceLists && node.type === "ArrayExpression" && isTraceableList(node, parent)) {
        const site = getListSite(key, lists.push(node as Located<ArrayExpression>) - 1);
        const parentSite = JSON.stringify(parentSites.get(node) ?? null);
        output.appendRight(start, `${RUNTIME}.list("${site}", `);
        output.prependLeft(end, `, ${parentSite})`);
        for (const element of node.elements as Located[]) {
          parentSites.set(withoutTypes(element), site);
          output.appendRight(element.start, "[").prependLeft(element.end, "]");
        }
      }
      // Vite needs to find `import.meta.glob` as it's written, including its arguments
      return !(node.type === "CallExpression" && isMetaCall(node));
    });

    // Only the latest version of a file can be edited
    const previous = this.byFile.get(file);
    if (previous !== undefined) {
      this.modules.delete(previous.key);
    }
    const module = { key, file, code, ast, calls, lists, imports };
    this.modules.set(key, module);
    this.byFile.set(file, module);
    return { code: output.toString(), map: output.generateMap({ source: id, hires: true }) };
  }

  getModule(key: ModuleKey): SourceModule | null {
    return this.modules.get(key) ?? null;
  }

  /** Returns the latest version of a file, if it's been loaded. */
  getModuleInFile(file: string): SourceModule | null {
    return this.byFile.get(file) ?? null;
  }

  /** Returns a module that another one imports, if it's been loaded. */
  getImport({ imports }: SourceModule, source: string): SourceModule | null {
    const file = imports.get(source);
    return (file !== undefined && this.byFile.get(file)) || null;
  }

  getCall(site: SiteId): { module: SourceModule; call: Located<CallExpression> } | null {
    const [key = "", index] = site.split(":");
    const module = this.modules.get(key);
    const call = module?.calls[Number(index)];
    return module === undefined || call === undefined ? null : { module, call };
  }

  getList(site: ListSite): { module: SourceModule; list: Located<ArrayExpression> } | null {
    const [key = "", index] = site.split(":list");
    const module = this.modules.get(key);
    const list = module?.lists[Number(index)];
    return module === undefined || list === undefined ? null : { module, list };
  }

  /** Returns every file that's been loaded. */
  getAll(): SourceModule[] {
    return [...this.modules.values()];
  }
}

function getListSite(moduleKey: string, listIndex: number): ListSite {
  return `${moduleKey}:list${listIndex}`;
}

export function getSiteId(moduleKey: string, callIndex: number): SiteId {
  return `${moduleKey}:${callIndex}`;
}

/**
 * Whether a call might only take a number or two, like `scaleX(LEFT + 0.1)`, so that it can be
 * solved for a result. Its arguments also have to be safe to run again.
 */
export function isHelperCall(call: CallExpression): boolean {
  return (
    call.arguments.length > 0 &&
    call.arguments.length <= MAX_HELPER_ARGUMENTS &&
    call.arguments.every(isArithmetic) &&
    getCalleeName(call.callee) !== null
  );
}

function isArithmetic(node: Node): boolean {
  switch (node.type) {
    case "NumericLiteral":
    case "Identifier":
      return true;
    case "MemberExpression":
      return !node.computed && isArithmetic(node.object);
    case "UnaryExpression":
      return node.operator === "-" && isArithmetic(node.argument);
    case "BinaryExpression":
      return (
        ["+", "-", "*", "/"].includes(node.operator) &&
        isArithmetic(node.left) &&
        isArithmetic(node.right)
      );
    default:
      return false;
  }
}

export function getNumber(node: Node): number | null {
  if (node.type === "NumericLiteral") {
    return node.value;
  }
  if (node.type === "UnaryExpression" && node.operator === "-") {
    const value = getNumber(node.argument);
    return value === null ? null : -value;
  }
  return null;
}

/** Returns the last part of a function's name, or null if it isn't called by name. */
export function getCalleeName(callee: Node): string | null {
  if (callee.type === "Identifier") {
    return callee.name;
  }
  const isName =
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    getCalleeName(callee.object) !== null;
  return isName ? (callee.property as { name: string }).name : null;
}

/** Returns code for a function that makes the same call with other numbers, and its arguments. */
function getHelperArguments(call: CallExpression, code: string): string {
  const [callee, ...args] = [call.callee, ...call.arguments].map((node) => {
    const { start, end } = node as Located;
    return code.slice(start, end);
  });
  return `(...__args) => ${callee}(...__args), [${args.join(", ")}]`;
}

function isTraceable(call: CallExpression, parent: Node | null): boolean {
  if (["Super", "Import"].includes(call.callee.type) || parent?.type === "Decorator") {
    return false;
  }

  // Other code can run while a call waits, which would look like it's part of the call. Vite also
  // needs to find its own features, like `import.meta.glob`, as they're written.
  let canTrace = true;
  walk(call, (node) => {
    if (["AwaitExpression", "YieldExpression"].includes(node.type)) {
      canTrace = false;
    }
    return canTrace && !/Function/.test(node.type);
  });
  return canTrace && !isMetaCall(call);
}

/** Whether a call uses `import.meta`. */
function isMetaCall(call: CallExpression): boolean {
  let isMeta = false;
  walk(call.callee, (node) => {
    isMeta ||= node.type === "MetaProperty";
    return !isMeta && node.type !== "CallExpression";
  });
  return isMeta;
}

/**
 * Whether a list could have objects in it, based on how its elements are written. A slide's
 * `animations` can also have empty builds, like one that nothing has been added to yet, which only
 * count there so that other lists of lists, like a table's data, are left alone.
 */
function isTraceableList({ elements }: ArrayExpression, parent: Node | null): boolean {
  const isAnimations =
    parent?.type === "ObjectProperty" &&
    !parent.computed &&
    parent.key.type === "Identifier" &&
    parent.key.name === "animations";
  return (
    elements.length > 0 &&
    elements.every((element) => element !== null && element.type !== "SequenceExpression") &&
    elements.some(
      (element) =>
        // A slide's animations can have lists of them that happen together
        (element!.type === "ArrayExpression" &&
          ((isAnimations && (element as ArrayExpression).elements.length === 0) ||
            isTraceableList(element as ArrayExpression, null))) ||
        [
          "CallExpression",
          "ConditionalExpression",
          "Identifier",
          "LogicalExpression",
          "MemberExpression",
          "SpreadElement",
          "TSAsExpression",
          "TSNonNullExpression",
        ].includes(element!.type),
    )
  );
}
