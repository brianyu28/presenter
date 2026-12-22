import type { CallExpression, ObjectProperty } from "@babel/types";

import type { TransitionValue } from "../shared/protocol";
import { Located, withoutTypes } from "./ast";
import { getName } from "./bindings";
import { addProperties, applyChanges } from "./codeEdits";
import { isPresenterCall, PRESENTER } from "./presenterApi";
import type { Draft } from "./SlideCode";
import type { SourceModule } from "./SourceModules";
import { getStaticValue } from "./traceProperties";

/** Returns a transition that's written out, like `MatchTransition({ duration: 500 })`. */
export function getTransitionValue(module: SourceModule, node: Located): TransitionValue | null {
  if (node.type === "NullLiteral") {
    return { type: null, duration: null };
  }
  if (!isPresenterCall(module, node, PRESENTER.matchTransition)) {
    return null;
  }
  const property = findDuration(node as Located<CallExpression>);
  const value = property && getStaticValue(withoutTypes(property.value as Located));
  return { type: "Match", duration: typeof value === "number" ? value : null };
}

/** Writes code for a transition, keeping any other options that the code for it has already. */
export function getTransitionCode({ imports }: Draft, { duration, type }: TransitionValue): string {
  if (type === null) {
    return "null";
  }
  const options = duration === null ? "" : `{ duration: ${duration} }`;
  return `${imports.add(PRESENTER.package, PRESENTER.matchTransition)}(${options})`;
}

/**
 * Changes how long a transition that's written out takes, keeping its other options. Returns
 * whether it could, or otherwise all of its code needs to be replaced.
 */
export function changeTransition(
  { imports, module, output }: Draft,
  node: Located,
  { duration, type }: TransitionValue,
): boolean {
  if (type === null || !isPresenterCall(module, node, PRESENTER.matchTransition)) {
    return false;
  }
  const call = node as Located<CallExpression>;
  const argument = call.arguments[0] as Located | undefined;
  const options = argument && withoutTypes(argument);
  if (options?.type !== "ObjectExpression") {
    return false;
  }
  const existing = findDuration(call);
  if (existing === null && duration !== null) {
    addProperties(output, module, {
      type: "add-properties",
      module: module.key,
      target: "object",
      start: options.start,
      end: options.end,
      path: [],
      properties: [{ key: "duration", text: String(duration) }],
    });
  } else if (existing !== null && duration !== null) {
    // The whole property is replaced, since its value could be a variable that's also its name
    output.update(existing.start, existing.end, `duration: ${duration}`);
  } else if (existing !== null && options.properties.length > 1) {
    const { end, start } = withoutTypes(existing.value as Located);
    applyChanges(output, imports, module, [
      { type: "remove-property", module: module.key, start, end },
    ]);
  } else {
    return false;
  }
  return true;
}

/** Returns the property for how long a transition takes, if it's written in its options. */
function findDuration(call: Located<CallExpression>): Located<ObjectProperty> | null {
  const [options] = call.arguments as Located[];
  const value = options && withoutTypes(options);
  const property =
    value?.type === "ObjectExpression"
      ? value.properties.findLast(
          (candidate) =>
            candidate.type === "ObjectProperty" && getName(candidate.key) === "duration",
        )
      : undefined;
  return property?.type === "ObjectProperty" ? (property as Located<ObjectProperty>) : null;
}
