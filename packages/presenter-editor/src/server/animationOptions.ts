import type { CallExpression, ObjectProperty } from "@babel/types";

import { Located, withoutTypes } from "./ast";
import { findBinding, getName } from "./bindings";
import { addProperties } from "./codeEdits";
import { EditorError } from "./EditorError";
import { removeFromList } from "./listEdits";
import { ANIMATION_OPTIONS_INDEXES } from "./presenterApi";
import type { Draft } from "./SlideCode";
import { getCalleeName, SourceModule, SourceModules } from "./SourceModules";
import { getStaticValue } from "./traceProperties";

/** Finds an animation's options, and one of them if it's written there. */
export function findAnimationOption(
  call: Located<CallExpression>,
  key: string,
): {
  /** The argument for the options, or undefined if there isn't one */
  readonly options: Located | undefined;
  readonly property: Located<ObjectProperty> | undefined;
  /** Whether the option could also come from code like `...FAST`, or a constant */
  readonly couldBeElsewhere: boolean;
} {
  const index = ANIMATION_OPTIONS_INDEXES[getCalleeName(call.callee) ?? ""];
  if (index === undefined || call.arguments.length < index) {
    throw new EditorError("This can only be changed in the code.");
  }
  const options = call.arguments[index] as Located | undefined;
  const value = options && withoutTypes(options);
  if (value?.type !== "ObjectExpression") {
    const isPlain = value === undefined || getStaticValue(value) !== undefined;
    return { options, property: undefined, couldBeElsewhere: !isPlain };
  }
  const property = value.properties.findLast(
    (candidate): candidate is Located<ObjectProperty> =>
      candidate.type === "ObjectProperty" && getName(candidate.key) === key,
  );
  const couldBeElsewhere = value.properties.some(({ type }) => type === "SpreadElement");
  return { options, property, couldBeElsewhere };
}

/** Gives an animation an option, like its easing, keeping any others that it has. */
export function setAnimationOption(
  { module, output }: Draft,
  modules: SourceModules,
  call: Located<CallExpression>,
  key: string,
  text: string,
): void {
  const { options, property } = findAnimationOption(call, key);
  if (options === undefined) {
    output.appendLeft((call.arguments.at(-1) as Located).end, `, { ${key}: ${text} }`);
    return;
  }
  if (property !== undefined) {
    output.update(property.start, property.end, `${key}: ${text}`);
    return;
  }
  if (addToDuration({ module, output }, modules, options, key, text)) {
    return;
  }
  const value = withoutTypes(options);
  const { end, start } = value;
  addProperties(output, module, {
    type: "add-properties",
    module: module.key,
    target: value.type === "ObjectExpression" ? "object" : "expression",
    start,
    end,
    path: [],
    properties: [{ key, text }],
  });
}

/**
 * Adds to options that are only a duration, like `FadeIn(title, 800)`. Returns whether they were.
 */
export function addToDuration(
  { module, output }: Pick<Draft, "module" | "output">,
  modules: SourceModules,
  options: Located,
  key: string,
  text: string,
): boolean {
  const value = withoutTypes(options);
  if (!isNumberCode(modules, module, value)) {
    return false;
  }
  const duration = module.code.slice(value.start, value.end);
  output.update(
    options.start,
    options.end,
    key === "duration" ? text : `{ duration: ${duration}, ${key}: ${text} }`,
  );
  return true;
}

/** Takes out an option that an animation has, along with its options if there aren't any others. */
export function removeAnimationOption(
  { module, output }: Draft,
  call: Located<CallExpression>,
  key: string,
): void {
  const { options, property } = findAnimationOption(call, key);
  const value = options && withoutTypes(options);
  if (options === undefined || property === undefined || value?.type !== "ObjectExpression") {
    return;
  }
  const args = call.arguments as Located[];
  const previous = args[args.indexOf(options) - 1];
  if (value.properties.length === 1 && options === args.at(-1) && previous !== undefined) {
    output.remove(previous.end, options.end);
  } else {
    removeFromList(output, module.code, value.properties as Located[], [property]);
  }
}

/** Whether code is a number, a calculation, or a constant that is a number. */
function isNumberCode(modules: SourceModules, module: SourceModule, node: Located): boolean {
  if (node.type === "BinaryExpression") {
    return /^[-+*/%]/.test(node.operator);
  }
  if (node.type !== "Identifier") {
    return typeof getStaticValue(node) === "number";
  }
  const binding = findBinding(modules, module, node, node.name);
  return (
    binding.type === "constant" &&
    binding.accesses.length === 0 &&
    typeof getStaticValue(binding.node) === "number"
  );
}
