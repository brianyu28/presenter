import type { CallExpression, File } from "@babel/types";
import { createHash } from "crypto";
import MagicString from "magic-string";

import { SiteId } from "../shared/protocol";
import { Located, Node, parseSource, walk } from "./ast";

export interface SourceModule {
  readonly key: string;
  readonly file: string;
  readonly code: string;
  readonly ast: File;
  /** Calls that are traced, which sites refer to by index */
  readonly calls: Located<CallExpression>[];
}

const RUNTIME = "__presenterEditor";
const MAX_HELPER_ARGUMENTS = 2;

/** The source files that make up a presentation, as they were when they were last loaded. */
export class SourceModules {
  private readonly modules = new Map<string, SourceModule>();

  /**
   * Returns code that behaves the same way, but also reports every call that it makes. Each call
   * `f(x)` becomes `trace.end(id, trace.start(id), f(x))`, so that when an object is created, the
   * calls in progress say where it came from.
   */
  instrument(file: string, code: string) {
    const ast = parseSource(code, file);
    const key = createHash("sha256")
      .update(file)
      .update("\0")
      .update(code)
      .digest("hex")
      .slice(0, 12);
    const calls: SourceModule["calls"] = [];
    const output = new MagicString(code);

    // Functions can be called before their module runs if modules import each other, so this only
    // refers to a global
    walk(ast.program, (node, parent) => {
      const { start, end } = node as Located;
      if (node.type === "NewExpression" && getCalleeName(node.callee) === "BrowserCanvasRenderer") {
        output.appendRight(start, `${RUNTIME}.addRenderer(`).prependLeft(end, ")");
      }
      if (node.type === "CallExpression" && isTraceable(node, parent)) {
        const site = `"${getSiteId(key, calls.push(node as Located<CallExpression>) - 1)}"`;
        output.appendRight(start, `${RUNTIME}.end(${site}, ${RUNTIME}.start(${site}), `);
        output.prependLeft(end, isHelperCall(node) ? `, ${getHelperFunction(node, code)})` : ")");
      }
    });

    // Only the latest version of a file can be edited
    for (const module of this.modules.values()) {
      if (module.file === file) {
        this.modules.delete(module.key);
      }
    }
    this.modules.set(key, { key, file, code, ast, calls });
    return { code: output.toString(), map: output.generateMap({ source: file, hires: true }) };
  }

  getCall(site: SiteId): { module: SourceModule; call: Located<CallExpression> } | null {
    const [key = "", index] = site.split(":");
    const module = this.modules.get(key);
    const call = module?.calls[Number(index)];
    return module === undefined || call === undefined ? null : { module, call };
  }
}

export function getSiteId(moduleKey: string, callIndex: number): SiteId {
  return `${moduleKey}:${callIndex}`;
}

/** Whether a call only takes a number or two, like `scaleX(0.5)`, so can be solved for a result. */
export function isHelperCall(call: CallExpression): boolean {
  return (
    call.arguments.length > 0 &&
    call.arguments.length <= MAX_HELPER_ARGUMENTS &&
    call.arguments.every((argument) => getNumber(argument) !== null) &&
    getCalleeName(call.callee) !== null
  );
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

/** Returns a function that makes the same call with other numbers. */
function getHelperFunction(call: CallExpression, code: string): string {
  const { start, end } = call.callee as Located;
  return `(...args) => ${code.slice(start, end)}(...args)`;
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
  walk(call.callee, (node) => {
    canTrace &&= node.type !== "MetaProperty";
    return canTrace && node.type !== "CallExpression";
  });
  return canTrace;
}
