import type { CallExpression, ObjectExpression } from "@babel/types";

import {
  Expression,
  NumberCode,
  PropertyTrace,
  StaticValue,
  TextLineCode,
  TraceRequest,
  TraceStep,
} from "../shared/protocol";
import { Located, Node, withoutTypes } from "./ast";
import { Access, findBinding, findFunction, getName, getOwnerName } from "./bindings";
import { CHANGING_ANIMATIONS, CONTENT_KEYS, PRESENTER, TEXT_VALUE_KEY } from "./presenterApi";
import { SourceFiles } from "./SourceFiles";
import {
  getCalleeName,
  getNumber,
  getSiteId,
  isHelperCall,
  SourceModule,
  SourceModules,
} from "./SourceModules";

interface Frame {
  readonly site: string;
  /** Where the object is in what the call returned, which is "" if it's the object itself */
  readonly result: string | null;
  readonly module: SourceModule;
  readonly call: Located<CallExpression>;
}

/** Some code, and where it was running. */
interface Ref {
  readonly module: SourceModule;
  /** The index of the call that the code is part of, or that it's in a function called by */
  readonly frame: number;
  readonly node: Located;
  /** The constant that the code is the value of, or part of the value of */
  readonly constant: TraceStep["constant"];
  /** Properties that aren't included, if this is the rest of an object */
  readonly omitted: string[];
  /** Whether the code could be replaced with an object that has more properties */
  readonly canExtend: boolean;
  /** The property's name, if the code is a property like `{ x }` */
  readonly shorthand: string | null;
}

/** The code for a value, or why there isn't any. */
type Result = Ref | "absent" | "unknown";

const MAX_DEPTH = 100;

/**
 * Follows properties of an object back through the code that gave them their values: constants,
 * spreads, and the parameters of each function that was called to create the object.
 */
export function traceProperties(
  modules: SourceModules,
  files: SourceFiles,
  { frames, keys }: TraceRequest,
): Record<string, PropertyTrace> {
  const calls: Frame[] = [];
  for (const { result, site } of frames) {
    const found = modules.getCall(site);
    if (found === null) {
      break;
    }
    calls.push({ site, result, ...found });
  }
  const result = frames[0]?.result ?? null;
  return Object.fromEntries(
    keys.map((key) => [key, new Tracer(modules, files, calls).trace(key, result)]),
  );
}

class Tracer {
  private readonly steps: TraceStep[] = [];
  private depth = 0;
  /** A component that uses the value in more than one place, so that changing it affects them all */
  private component: string | null = null;

  constructor(
    private readonly modules: SourceModules,
    private readonly files: SourceFiles,
    private readonly frames: Frame[],
  ) {}

  trace(key: string, result: string | null): PropertyTrace {
    const start = key === TEXT_VALUE_KEY || key === "text" ? this.findTextFrame() : 0;
    const frame = this.frames[start];
    if (frame === undefined || result === null) {
      return { steps: [], hasValue: false };
    }

    const { call, module } = frame;
    const args = call.arguments.map(withoutTypes);
    const getArgument = (node: Located) => this.createRef(module, start, node, { canExtend: true });
    let hasValue = false;
    // The first argument of an animation is the object that it's for
    const isAnimation = CHANGING_ANIMATIONS.includes(getCalleeName(call.callee) ?? "");
    const isContent = CONTENT_KEYS.includes(key) && result === "" && !isAnimation;
    const content = args[0] && args[0].type !== "ObjectExpression" ? args[0] : null;
    if (isContent && content !== null) {
      hasValue = this.traceValue(getArgument(content));
    } else if (key === TEXT_VALUE_KEY && isTextCall(call) && result === "") {
      // A number is a text object's first argument, like `Text(85)`, unless its props set it
      const properties = this.getPropertiesArgument(start, args.slice(1));
      if (properties !== null && this.traceKey(getArgument(properties), key)) {
        return { steps: this.steps, hasValue: true };
      }
      this.steps.length = 0;
      this.component = null;
      if (content === null) {
        // Without a first argument, there's nowhere to put a number without changing the text
        return { steps: [], hasValue: false };
      }
      hasValue = this.traceValue(getArgument(content));
      return { steps: this.steps, hasValue, isContent: true };
    } else {
      const properties = this.getPropertiesArgument(start, args);
      // By convention, a component that returns a `group` takes its properties as `groupProps`
      const parentKey = result === "" ? null : `${result}Props`;
      if (properties === null) {
        if (parentKey === null) {
          this.addCallStep(start, [key]);
        }
      } else if (parentKey === null) {
        hasValue = this.traceKey(getArgument(properties), key);
      } else {
        const parent = this.find(getArgument(properties), parentKey, [key]);
        this.steps.length = 0;
        hasValue = typeof parent === "object" && this.traceKey(parent, key);
      }
    }
    return { steps: this.steps, hasValue, ...(isContent && content !== null && { isContent }) };
  }

  /**
   * Returns the call to `Text` that created a text object, whose first argument is its text or its
   * number. Calls inside Presenter.js's own `Text` come before it when Presenter.js is traced too,
   * like when it's linked from another directory. Returns the first call if there isn't one.
   */
  private findTextFrame(): number {
    const index = this.frames.findIndex(
      ({ call }, frameIndex) => isTextCall(call) && this.isObjectResult(frameIndex),
    );
    return index === -1 ? 0 : index;
  }

  /** Whether a call returned the object itself, rather than something that it's part of. */
  private isObjectResult(frameIndex: number): boolean {
    return this.frames[frameIndex]?.result === "";
  }

  /** Returns the argument that gives an object's properties. */
  private getPropertiesArgument(frameIndex: number, args: Located[]): Located | null {
    const { module } = this.frames[frameIndex]!;
    const objects = args.filter(({ type }) => type === "ObjectExpression");
    // An animation's properties come before its options
    const object = args.length > 2 ? objects[0] : objects.at(-1);
    if (object !== undefined) {
      return object;
    }
    if (args.length > 1) {
      return args[1] ?? null;
    }
    // A single argument could be something else, like the object to animate
    const [argument] = args;
    const target = argument && this.follow(this.createRef(module, frameIndex, argument), []);
    this.steps.length = 0;
    return typeof target === "object" && target.node.type === "ObjectExpression" ? argument! : null;
  }

  /** Adds steps for where an object gets a property. Returns whether the last one is its value. */
  private traceKey(object: Ref, key: string): boolean {
    const value = this.find(object, key, []);
    return typeof value === "object" && this.traceValue(value);
  }

  /** Adds steps for each piece of code that a value passes through. */
  private traceValue(ref: Ref): boolean {
    this.addStep(ref, {
      type: "replace",
      expression: this.getExpression(ref),
      spreadKey: null,
    });
    const stepCount = this.steps.length;
    const value = this.follow(ref, []);
    if (typeof value === "object") {
      return this.traceValue(value);
    }
    if (value === "unknown") {
      // The last code that's known still gives the value
      this.steps.length = stepCount;
      return true;
    }
    return false;
  }

  /**
   * Finds the code for an object's property. `childKeys` are the keys to look for within it
   * afterwards, so that steps can add everything that's missing.
   */
  private find(object: Ref, key: string, childKeys: string[]): Result {
    if (object.omitted.includes(key)) {
      return "absent";
    }
    const stepCount = this.steps.length;
    const result = this.findInObject(object, key, childKeys);
    if (typeof result === "object" && childKeys.length > 0) {
      // Adding the property again would lose the rest of what's in it
      this.steps.length = stepCount;
    }
    return result;
  }

  private findInObject(object: Ref, key: string, childKeys: string[]): Result {
    const { canExtend, node } = object;
    const keys = [key, ...childKeys];
    if (node.type === "ObjectExpression") {
      return this.findInLiteral(object, node, keys);
    }

    if (canExtend) {
      this.addPropertyStep(object, "expression", keys);
    }
    if (node.type === "CallExpression" && childKeys.length === 0) {
      // Only running the code says whether this gives the property, so keep looking too
      this.addStep(object, {
        type: "replace",
        expression: this.getExpression(object),
        spreadKey: key,
      });
      return "absent";
    }
    const target = this.follow(object, keys);
    return typeof target === "object" ? this.find(target, key, childKeys) : target;
  }

  private findInLiteral(object: Ref, node: ObjectExpression, keys: string[]): Result {
    const [key, ...childKeys] = keys as [string, ...string[]];
    const isKey = (property: Node) =>
      property.type !== "SpreadElement" &&
      "key" in property &&
      getName(property.key as Node) === key;
    if (!node.properties.some(isKey)) {
      this.addPropertyStep(object, "object", keys);
    }

    // Later properties replace earlier ones
    for (const property of node.properties.toReversed()) {
      if (property.type === "SpreadElement") {
        const spread = { ...object, node: withoutTypes(property.argument), canExtend: false };
        const result = this.find({ ...spread, omitted: [] }, key, childKeys);
        if (result !== "absent") {
          return result;
        }
      } else if (property.type !== "ObjectProperty" || property.computed) {
        if (property.computed || isKey(property)) {
          return "unknown";
        }
      } else if (isKey(property)) {
        return {
          ...object,
          node: withoutTypes(property.value),
          omitted: [],
          canExtend: true,
          shorthand: property.shorthand ? key : null,
        };
      }
    }
    return "absent";
  }

  /** Returns the code for what a name refers to. `keys` are what will be looked for in it. */
  private follow(ref: Ref, keys: string[]): Result {
    const { frame, module, node } = ref;
    if (++this.depth > MAX_DEPTH) {
      return "unknown";
    }

    if (node.type === "MemberExpression") {
      const key = node.computed ? null : getName(node.property);
      if (key === null) {
        return "unknown";
      }
      const object = { ...ref, node: withoutTypes(node.object), canExtend: false, shorthand: null };
      const value = this.find(object, key, keys);
      const name = module.code.slice(node.start, node.end);
      return typeof value !== "object" || value.constant === null
        ? value
        : { ...value, constant: { ...value.constant, name } };
    }
    if (node.type !== "Identifier") {
      return "unknown";
    }

    const binding = findBinding(this.modules, module, node, node.name);
    const isPartOfComponent =
      binding.type === "parameter" ||
      (binding.type === "constant" && binding.accesses.length > 0 && !binding.isExported);
    if (isPartOfComponent && keys.length === 0 && binding.useCount > 1) {
      this.component ??= getOwnerName(module, node);
    }
    if (binding.type === "constant") {
      const constant = {
        name: binding.name,
        isShared: binding.isExported || ref.constant?.isShared === true || binding.useCount > 1,
        // Constants can use other constants, but what matters is the code that isn't one itself
        user: ref.constant?.user ?? {
          module: module.key,
          owner: getOwnerName(module, node),
        },
      };
      const value = this.createRef(binding.module, frame, binding.node, { constant });
      return this.access(value, binding.accesses, keys, value);
    }
    if (binding.type === "parameter") {
      const callerIndex = this.frames.findIndex(
        (caller, index) =>
          index > frame &&
          findFunction(this.modules, caller.module, caller.call.callee as Located) === binding.fn,
      );
      const caller = this.frames[callerIndex];
      if (caller === undefined) {
        return "unknown";
      }
      const args = caller.call.arguments.slice(0, binding.index + 1);
      if (args.some(({ type }) => type === "SpreadElement")) {
        return "unknown";
      }
      const argument = args[binding.index];
      const allKeys = [...getKeys(binding.accesses), ...keys];
      if (argument === undefined && args.length === binding.index && allKeys.length > 0) {
        this.addCallStep(callerIndex, allKeys);
      }
      const value =
        argument === undefined
          ? "absent"
          : this.createRef(caller.module, callerIndex, withoutTypes(argument), { canExtend: true });
      return this.access(value, binding.accesses, keys, this.createRef(module, frame, node));
    }
    return "unknown";
  }

  /** Gets part of a value, as destructuring does. */
  private access(value: Result, accesses: Access[], keys: string[], scope: Ref): Result {
    let result = value;
    for (const [index, access] of accesses.entries()) {
      if (result === "unknown") {
        return result;
      }
      if (access.type === "default") {
        if (result === "absent") {
          const allKeys = [...getKeys(accesses.slice(index)), ...keys];
          // Like Presenter.js's own `props = null`, which spreads in as nothing
          const isEmpty =
            (access.node.type === "ObjectExpression" && access.node.properties.length === 0) ||
            access.node.type === "NullLiteral" ||
            (access.node.type === "Identifier" && access.node.name === "undefined");
          if (allKeys.length > 0 && !isEmpty) {
            // Giving some of an object's properties would lose the rest of the default
            this.steps.length = 0;
          }
          result = this.createRef(scope.module, scope.frame, access.node);
        }
      } else if (result !== "absent") {
        if (access.type === "key") {
          const childKeys = [...getKeys(accesses.slice(index + 1)), ...keys];
          result = this.find(result, access.key, childKeys);
        } else {
          result = { ...result, omitted: [...result.omitted, ...access.keys] };
        }
      }
    }
    return result;
  }

  private createRef(
    module: SourceModule,
    frame: number,
    node: Located,
    options: Partial<Ref> = {},
  ): Ref {
    return {
      module,
      frame,
      node,
      constant: null,
      omitted: [],
      canExtend: false,
      shorthand: null,
      ...options,
    };
  }

  private addStep({ constant, frame, module, node }: Ref, action: TraceStep["action"]): void {
    this.steps.push({
      site: this.frames[frame]!.site,
      module: module.key,
      library: this.files.getLibraryName(module.file),
      isEditable: this.files.isEditable(module.file),
      owner: getOwnerName(module, node),
      component: this.component,
      constant,
      action,
    });
  }

  private addPropertyStep(ref: Ref, target: "object" | "call" | "expression", keys: string[]) {
    const { end, start } = ref.node;
    const path = keys.slice(0, -1);
    this.addStep(ref, { type: "add", target, start, end, path, key: keys.at(-1)! });
  }

  /** Adds a step that gives a call another argument. */
  private addCallStep(frameIndex: number, keys: string[]): void {
    const { call, module } = this.frames[frameIndex]!;
    this.addPropertyStep(this.createRef(module, frameIndex, call), "call", keys);
  }

  private getExpression({ module, node, shorthand }: Ref): Expression {
    const { end, start } = node;
    const text = module.code.slice(start, end);
    const base = { start, end, text, shorthand, numberCode: getNumberCode(module, node) };
    const value = getStaticValue(node);
    if (value !== undefined) {
      return { ...base, kind: "value", value };
    }
    const callIndex = module.calls.indexOf(node as Located<CallExpression>);
    if (node.type === "CallExpression" && isHelperCall(node) && callIndex !== -1) {
      const args = (node.arguments as Located[]).map((argument) => ({
        start: argument.start,
        end: argument.end,
        numberCode: getNumberCode(module, argument),
      }));
      return { ...base, kind: "helper", site: getSiteId(module.key, callIndex), args };
    }
    const lines = getTextLines(module.code, node);
    return lines === null ? { ...base, kind: "other" } : { ...base, kind: "text", lines };
  }
}

/** Whether a call is to `Text`, which takes text or a number as its first argument. */
function isTextCall(call: Located<CallExpression>): boolean {
  return getCalleeName(call.callee) === PRESENTER.text;
}

/** Reads the code for text with parts that have their own styles, or returns null if it's not. */
function getTextLines(code: string, node: Node): TextLineCode[] | null {
  if (node.type !== "ArrayExpression") {
    return null;
  }
  const lines = node.elements.map((element): TextLineCode | null => {
    if (element?.type === "CallExpression" && getCalleeName(element.callee) === "TextParagraph") {
      const [units, props] = element.arguments as Located[];
      const unitCodes = units === undefined ? null : getTextUnits(code, units);
      return unitCodes && { units: unitCodes, props: props ? getText(code, props) : null };
    }
    const units = element === null ? null : getTextUnits(code, element);
    return units && { units, props: null };
  });
  return lines.every((line) => line !== null) ? lines : null;
}

function getTextUnits(code: string, node: Node): TextLineCode["units"] | null {
  if (typeof getStaticValue(node) === "string") {
    return [null];
  }
  if (node.type !== "ArrayExpression") {
    return null;
  }
  const units: TextLineCode["units"] = [];
  for (const element of node.elements) {
    if (element !== null && typeof getStaticValue(element) === "string") {
      units.push(null);
      continue;
    }
    const isUnit =
      element?.type === "CallExpression" && getCalleeName(element.callee) === "TextUnit";
    const [text, style] = isUnit ? (element.arguments as Located[]) : [];
    if (text === undefined || typeof getStaticValue(text) !== "string") {
      return null;
    }
    const properties = style?.type === "ObjectExpression" ? style.properties : [];
    units.push(
      style === undefined
        ? null
        : {
            text: getText(code, style),
            properties: Object.fromEntries(
              properties.flatMap((property) =>
                property.type === "ObjectProperty" &&
                property.key.type === "Identifier" &&
                !property.computed
                  ? [[property.key.name, getText(code, property.value as Located)]]
                  : [],
              ),
            ),
          },
    );
  }
  return units;
}

function getText(code: string, { end, start }: Located): string {
  return code.slice(start, end);
}

function getNumberCode({ code }: SourceModule, node: Located): NumberCode {
  const value = getNumber(node);
  if (value !== null) {
    return { prefix: "", value };
  }

  const text = code.slice(node.start, node.end);
  if (node.type === "BinaryExpression" && ["+", "-"].includes(node.operator)) {
    const number = getNumber(node.right);
    const right = node.right as Located;
    const operator = /\s*([+-])\s*$/.exec(code.slice(node.start, right.start));
    if (number !== null && operator !== null) {
      const prefix = text.slice(0, operator.index);
      return { prefix, value: node.operator === "-" ? -number : number };
    }
  }
  const isSimple = [
    "BinaryExpression",
    "CallExpression",
    "Identifier",
    "MemberExpression",
    "UnaryExpression",
  ].includes(node.type);
  const isLowPrecedence = node.type === "BinaryExpression" && !/^[-+*/%]/.test(node.operator);
  return { prefix: isSimple && !isLowPrecedence ? text : `(${text})`, value: 0 };
}

/** Whether code is `String.raw`, the tag for strings that keep their backslashes. */
function isStringRaw(node: Node): boolean {
  return (
    node.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    node.object.name === "String" &&
    node.property.type === "Identifier" &&
    node.property.name === "raw"
  );
}

function getKeys(accesses: Access[]): string[] {
  return accesses.flatMap((access) => (access.type === "key" ? [access.key] : []));
}

/** Returns the value of code that's written out in full, or `undefined` if it has to be run. */
export function getStaticValue(node: Node): StaticValue | undefined {
  switch (node.type) {
    case "StringLiteral":
    case "BooleanLiteral":
      return node.value;
    case "NullLiteral":
      return null;
    case "TemplateLiteral":
      return node.expressions.length === 0
        ? (node.quasis[0]?.value.cooked ?? undefined)
        : undefined;
    // Keeps backslashes as they're written, which LaTeX uses for its commands
    case "TaggedTemplateExpression":
      return isStringRaw(node.tag) && node.quasi.expressions.length === 0
        ? node.quasi.quasis[0]?.value.raw
        : undefined;
    case "ArrayExpression": {
      const values = node.elements.map((element) =>
        element === null ? undefined : getStaticValue(element),
      );
      return values.includes(undefined) ? undefined : (values as StaticValue[]);
    }
    default:
      return getNumber(node) ?? undefined;
  }
}
