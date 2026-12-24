import type { CallExpression, ObjectProperty } from "@babel/types";

import {
  Api,
  ColorValue,
  ComponentCall,
  ComponentOption,
  HistoryState,
  ListValue,
  OptionValue,
  OptionPath,
  OptionType,
  TransitionValue,
} from "../shared/protocol";
import { Located, Node, withoutTypes } from "./ast";
import { getName } from "./bindings";
import { addToDuration, setAnimationOption } from "./animationOptions";
import { addProperties, applyChanges } from "./codeEdits";
import { ComponentCatalog } from "./ComponentCatalog";
import { Option } from "./componentTypes";
import { EditorError } from "./EditorError";
import { insertAfterItem } from "./listEdits";
import { getListCode, getListValue, isListValue } from "./listOptions";
import { ANIMATION_OPTIONS_INDEXES, isPresenterCall, PRESENTER } from "./presenterApi";
import { AUDIO_FILES, PublicFiles } from "./PublicFiles";
import { removeImports } from "./removeUnused";
import { Draft, SlideCode } from "./SlideCode";
import { getCalleeName, SourceModule, SourceModules } from "./SourceModules";
import { getStaticValue } from "./traceProperties";
import { changeTransition, getTransitionCode, getTransitionValue } from "./transitionOption";

type Request<K extends keyof Api> = Parameters<Api[K]>[0];

/** Reads and changes the options that code passes to components, like a circle's color. */
export class OptionEditor {
  constructor(
    private readonly slideCode: SlideCode,
    private readonly catalog: ComponentCatalog,
    private readonly publicFiles: PublicFiles,
    private readonly modules: SourceModules,
  ) {}

  getComponentCalls({ sites }: Request<"getComponentCalls">): ComponentCall[] {
    return sites.flatMap((site) => {
      const { call, module } = this.slideCode.getCall(site);
      const options = this.catalog.getCallOptions(module.file, call.start, call.end);
      const name = getCalleeName(call.callee);
      return options === null || name === null
        ? []
        : [{ site, name, options: options.map((option) => describeOption(module, call, option)) }];
    });
  }

  setOption({ path: optionPath, site, value }: Request<"setOption">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(site);
    const option = this.catalog
      .getCallOptions(module.file, call.start, call.end)
      ?.find((other) => other.path.join() === optionPath.join());
    if (option === undefined) {
      throw new EditorError("This can't be changed here.");
    }

    const draft = this.slideCode.createDraft(module);
    const argument = call.arguments[option.path[0]] as Located | undefined;
    const existing = findOptionValue(call, option.path);
    if (option.type.kind === "transition" && existing !== null) {
      const node = withoutTypes(existing.node);
      if (value === null) {
        const { end, start } = node;
        applyChanges(draft.output, draft.imports, module, [
          { type: "remove-property", module: module.key, start, end },
        ]);
        removeImports(draft.output, module, [node]);
        return this.slideCode.apply(draft);
      }
      if (isTransitionValue(value) && changeTransition(draft, node, value)) {
        return this.slideCode.apply(draft);
      }
      // The new code can use the import for a transition that it replaces
      const isMatch = isPresenterCall(module, node, PRESENTER.matchTransition);
      if (!isMatch || (isTransitionValue(value) && value.type === null)) {
        removeImports(draft.output, module, [node]);
      }
    }
    const text = getOptionCode(
      draft,
      option.type,
      value,
      existing,
      existing?.node.start ?? argument?.start ?? call.start,
    );
    const [index, key] = option.path;
    if (
      key !== undefined &&
      index === ANIMATION_OPTIONS_INDEXES[getCalleeName(call.callee) ?? ""]
    ) {
      setAnimationOption(draft, this.modules, call, key, text);
    } else if (
      key === undefined ||
      argument === undefined ||
      !addToDuration(draft, this.modules, argument, key, text)
    ) {
      writeOption(draft, call, option.path, existing, text);
    }
    return this.slideCode.apply(draft);
  }

  /**
   * Sets the presentation's audio to a file, in place of any audio that it has. Audio that other
   * code sets, like a variable, is left for that code to change.
   */
  setSoundtrack({ name, site, upload }: Request<"setSoundtrack">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(site);
    const option = this.catalog
      .getCallOptions(module.file, call.start, call.end)
      ?.find((other) => other.name === "soundtrack");
    if (option === undefined) {
      throw new EditorError(
        "The presentation's audio can't be set here. Set its soundtrack option in the code.",
      );
    }
    const existing = findOptionValue(call, option.path);
    const value = existing && withoutTypes(existing.node);
    if (
      value &&
      value.type !== "NullLiteral" &&
      !isPresenterCall(module, value, PRESENTER.soundtrack)
    ) {
      throw new EditorError(
        "The presentation's audio is set by other code, so it can only be changed there.",
      );
    }
    return this.publicFiles.use(name, upload, AUDIO_FILES, ({ changes, path }) => {
      const draft = this.slideCode.createDraft(module);
      const soundtrack = draft.imports.add(PRESENTER.package, PRESENTER.soundtrack);
      const text = `${soundtrack}({ src: ${JSON.stringify(path)} })`;
      writeOption(draft, call, option.path, existing, text);
      return this.slideCode.apply(draft, changes);
    });
  }
}

interface OptionValueNode {
  readonly node: Located;
  readonly shorthand: string | null;
}

/** Returns the code in a call that sets an option. */
export function findOptionValue(
  call: Located<CallExpression>,
  [index, key]: OptionPath,
): OptionValueNode | null {
  const argument = call.arguments[index] as Located | undefined;
  if (argument === undefined) {
    return null;
  }
  if (key === undefined) {
    const isUnset = argument.type === "Identifier" && argument.name === "undefined";
    return isUnset ? null : { node: argument, shorthand: null };
  }
  const props = withoutTypes(argument);
  if (props.type === "NumericLiteral" && key === "duration") {
    // An animation's options can be only a duration
    return { node: props, shorthand: null };
  }
  const property =
    props.type === "ObjectExpression"
      ? props.properties.findLast(
          (candidate): candidate is ObjectProperty =>
            candidate.type === "ObjectProperty" &&
            !candidate.computed &&
            getName(candidate.key) === key,
        )
      : undefined;
  return property === undefined
    ? null
    : { node: property.value as Located, shorthand: property.shorthand ? key : null };
}

export function describeOption(
  module: SourceModule,
  call: Located<CallExpression>,
  option: Option,
): ComponentOption {
  const existing = findOptionValue(call, option.path);
  if (existing === null) {
    return { ...option, text: null, value: null };
  }
  const node = withoutTypes(existing.node);
  const { end, start } = node;
  const value =
    option.type.kind === "color"
      ? getColor(module, node)
      : option.type.kind === "choice"
        ? getChoice(node, option.type)
        : option.type.kind === "list"
          ? getListValue(node, option.type.item)
          : option.type.kind === "transition"
            ? getTransitionValue(module, node)
            : (getStaticValue(node) ?? null);
  const isIndented = typeof value === "string" && getIndentedText(node, value) !== null;
  return {
    ...option,
    text: module.code.slice(start, end),
    value: isIndented ? getIndentedText(node, value) : value,
  };
}

/** Returns code for an option's value, in the same form as the code it's replacing. */
function getOptionCode(
  draft: Draft,
  type: OptionType,
  value: OptionValue,
  existing: OptionValueNode | null,
  at: number,
): string {
  const { imports, module } = draft;
  if (isTransitionValue(value)) {
    if (type.kind !== "transition") {
      throw new EditorError("This can't be changed here.");
    }
    return getTransitionCode(draft, value);
  }
  if (type.kind === "list") {
    if (!isListValue(value, type.item)) {
      throw new EditorError("This list can only have the values that its type allows.");
    }
    const lineStart = module.code.lastIndexOf("\n", at) + 1;
    return getListCode(value, type.item, /^\s*/.exec(module.code.slice(lineStart))![0]);
  }
  if (Array.isArray(value) && value.some((part) => typeof part === "object" && part !== null)) {
    throw new EditorError("This can't be changed here.");
  }
  if (typeof value === "object" && value !== null && "red" in value) {
    const { alpha, blue, green, red } = value;
    const channels = [red, green, blue, ...(alpha === 1 ? [] : [alpha * 255])];
    const hex = channels.map((channel) => Math.round(channel).toString(16).padStart(2, "0"));
    return `${imports.add(PRESENTER.package, PRESENTER.color)}("#${hex.join("")}")`;
  }
  if (type.kind === "choice") {
    const constant = type.choices.find((choice) => choice.value === value)?.constant;
    if (constant) {
      return `${imports.add(PRESENTER.package, constant.name)}.${constant.member}`;
    }
  }
  if (typeof value !== "string" || !value.includes("\n")) {
    return JSON.stringify(value);
  }

  if (type.kind === "text") {
    return JSON.stringify(value.split("\n").map((line) => (line === "" ? [] : [line])));
  }
  const escaped = value.replace(/[\\`]|\$\{/g, "\\$&");
  const node = existing && withoutTypes(existing.node);
  if (node && getIndentedText(node, String(getStaticValue(node))) !== null) {
    const lineStart = module.code.lastIndexOf("\n", node.start) + 1;
    const indent = /^\s*/.exec(module.code.slice(lineStart))![0];
    const lines = escaped.split("\n").map((line) => (line === "" ? "" : `${indent}  ${line}`));
    return `\`\n${lines.join("\n")}\n${indent}\``;
  }
  return `\`${escaped}\``;
}

function isTransitionValue(value: OptionValue): value is TransitionValue {
  return typeof value === "object" && value !== null && "type" in value && "duration" in value;
}

/** Returns text without the indentation that's only there to make the code line up. */
function getIndentedText(node: Node, text: string): string | null {
  if (node.type !== "TemplateLiteral" || !/^\n/.test(text)) {
    return null;
  }
  const lines = text
    .replace(/^\n/, "")
    .replace(/\n[^\S\n]*$/, "")
    .split("\n");
  const indents = lines
    .filter((line) => line.trim() !== "")
    .map((line) => /^\s*/.exec(line)![0].length);
  const indent = Math.min(...indents, Infinity);
  return lines.map((line) => line.slice(Math.min(indent, line.length))).join("\n");
}

function getChoice(
  node: Located,
  { choices }: Extract<OptionType, { kind: "choice" }>,
): string | number | null {
  const member = node.type === "MemberExpression" ? getName(node.property) : null;
  const value = getStaticValue(node);
  return (
    choices.find((choice) => choice.value === value || choice.constant?.member === member)?.value ??
    null
  );
}

/** Returns a color that's written out in full, like `Color("#2f7de1")`. */
function getColor(module: SourceModule, node: Located): ColorValue | null {
  if (node.type !== "CallExpression" || !isPresenterCall(module, node, PRESENTER.color)) {
    return null;
  }
  const values = node.arguments.map((argument) => getStaticValue(argument));
  const [first] = values;
  if (typeof first === "string") {
    const digits = first.replace("#", "");
    const hex = digits.length < 6 ? digits.replace(/./g, "$&$&") : digits;
    const channels = hex.match(/../g)?.map((pair) => parseInt(pair, 16)) ?? [];
    const [red, green, blue, alpha = 255] = channels;
    return red === undefined || green === undefined || blue === undefined || channels.some(isNaN)
      ? null
      : { red, green, blue, alpha: alpha / 255 };
  }
  const [red, green, blue, alpha = 1] = values;
  return [red, green, blue, alpha].every((value) => typeof value === "number")
    ? ({ red, green, blue, alpha } as ColorValue)
    : null;
}

/** Writes code for an option's value, in place of any code that sets it already. */
function writeOption(
  { module, output }: Draft,
  call: Located<CallExpression>,
  [index, key]: OptionPath,
  existing: OptionValueNode | null,
  text: string,
): void {
  const args = call.arguments as Located[];
  const argument = args[index];
  if (existing !== null) {
    const shorthand = existing.shorthand === null ? "" : `${existing.shorthand}: `;
    output.update(existing.node.start, existing.node.end, shorthand + text);
  } else if (argument !== undefined && key === undefined) {
    output.update(argument.start, argument.end, text);
  } else if (argument !== undefined && key !== undefined) {
    const { end, start, type } = withoutTypes(argument);
    const isEmpty =
      type === "NullLiteral" || module.code.slice(argument.start, argument.end) === "undefined";
    if (isEmpty) {
      output.update(argument.start, argument.end, `{ ${key}: ${text} }`);
    } else {
      addProperties(output, module, {
        type: "add-properties",
        module: module.key,
        target: type === "ObjectExpression" ? "object" : "expression",
        start,
        end,
        path: [],
        properties: [{ key, text }],
      });
    }
  } else {
    const skipped = Array<string>(index - args.length).fill("undefined");
    const items = [...skipped, key === undefined ? text : `{ ${key}: ${text} }`];
    insertIntoArguments({ module, output }, call, items);
  }
}

export function insertIntoArguments(
  { module, output }: Pick<Draft, "module" | "output">,
  call: Located<CallExpression>,
  items: string[],
): void {
  const lastArgument = call.arguments.at(-1) as Located | undefined;
  if (lastArgument === undefined) {
    output.appendLeft(call.end - 1, items.join(", "));
  } else {
    insertAfterItem(output, module.code, lastArgument, items);
  }
}
