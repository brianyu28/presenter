import type { NumberFormat, TextContent } from "presenter";

import type { Runtime } from "../../runtime/runtime";
import { FORMAT_OPTIONS, PropertyTrace, TEXT_CONTENT } from "../../shared/protocol";
import type { Holder } from "../session/objects";
import { getTextValue, isPlainFormat } from "../text/numberText";
import { areEqual } from "../values";
import { Edit, getNewPropertySource, getPropertySource, PropertySource, Target } from "./planEdit";

/**
 * Text objects show either some text or a number, which are written in the same place in the code:
 * the first argument of `Text`, unless its props give a number. These work out what to change to
 * show something else, wherever that is, or to change how a number is written.
 */

/** An object or an animation that says what a text object shows, or how it writes numbers. */
export interface TextHolder {
  readonly holder: Holder;
  /** Whether it's an animation that doesn't change this yet */
  readonly isNew: boolean;
  readonly traces: Record<string, PropertyTrace> | undefined;
}

export interface TextContext {
  readonly runtime: Runtime;
  readonly isEditingSharedCode: boolean;
}

/** The properties of text objects that are changed with these. */
export const TEXT_KEYS: ReadonlySet<string> = new Set(["text", "value", "format"]);

/** Returns what to change for a text object to show a number, or some text. */
export function getContentTargets(
  context: TextContext,
  textHolder: TextHolder,
  content: number | TextContent,
): Target[] {
  const { holder, isNew, traces = {} } = textHolder;
  const { props } = holder;
  const isNumber = typeof content === "number";
  const key = isNumber ? "value" : "text";
  const current = getTextValue(props) ?? props["text"];
  const create = (traceKey: string, currentValue: unknown = current): Target => ({
    key: traceKey,
    currentValue,
    value: content,
    isContent: true,
    source: getSource(context, holder, traces[traceKey], currentValue, content),
  });
  const createNew = (): Target => ({
    key,
    currentValue: null,
    value: content,
    source: getNewPropertySource(context.runtime, traces[key]),
  });
  const createCleared = (clearedKey: string): Target => ({
    key: clearedKey,
    currentValue: props[clearedKey],
    value: null,
    isCleared: true,
    isContent: true,
    source: getSource(context, holder, traces[clearedKey], props[clearedKey], null),
  });

  if (isNew) {
    return [createNew()];
  }
  const isValueInProps = traces["value"]?.hasValue === true;
  const cleared =
    !isNumber && isValueInProps && getTextValue(props) !== null ? [createCleared("value")] : [];
  if (traces[TEXT_CONTENT]?.hasValue && !(isNumber && isValueInProps)) {
    const target = create(TEXT_CONTENT, isValueInProps ? props["text"] : current);
    const property = isNumber ? create("value", props["value"]) : null;
    // A component's first argument could be something else, like a label next to its number
    return target.source.choice === null && property?.source.choice
      ? [property]
      : [target, ...cleared];
  }
  if (!holder.isAnimation) {
    return [create(key, props[key]), ...cleared];
  }

  // An animation only needs the property for what it changes to, in place of the other one
  const change = props[key] === undefined ? createNew() : create(key, props[key]);
  if (!isNumber) {
    return [change, ...cleared];
  }
  const text = createCleared("text");
  // A number shows instead of any text that has to stay
  const canRemoveText = isRemovable(text.source.choice?.edits[0]);
  return props["text"] != null && canRemoveText ? [change, text] : [change];
}

/**
 * Returns what to change to take out a text object's format, for when it no longer shows a number.
 * One that comes from somewhere other than its content does, like a component, doesn't matter.
 */
export function getUnusedFormatTargets(
  context: TextContext,
  textHolder: TextHolder,
  content: PropertySource,
): Target[] {
  const [target] = getFormatTargets(context, textHolder, null);
  const canRemove =
    target?.isCleared === true &&
    target.source.site === content.site &&
    isRemovable(target.source.choice?.edits[0]);
  return canRemove ? [target] : [];
}

/** Whether an edit is to code that can be left out, rather than only replaced. */
function isRemovable(edit: Edit | undefined): boolean {
  return edit !== undefined && "expression" in edit && edit.expression.isRemovable;
}

/** Returns what to change for a text object to write its number in another format. */
export function getFormatTargets(
  context: TextContext,
  { holder, isNew, traces = {} }: TextHolder,
  format: NumberFormat | null,
): Target[] {
  const current = holder.props["format"] ?? null;
  const create = (source: PropertySource): Target[] => [
    { key: "format", currentValue: current, value: format, isContent: true, source },
  ];
  if (isNew) {
    return create(getNewPropertySource(context.runtime, traces["format"]));
  }
  const [whole] = create(getSource(context, holder, traces["format"], current, format));
  if (format === null) {
    // Without a format, an animation leaves the one that there was before
    return [{ ...whole!, isCleared: !holder.isAnimation, isContent: false }];
  }
  if (!isPlainFormat(current)) {
    return [whole!];
  }

  // Changing only the options that are different keeps the rest of the code, like `...MONEY`
  const before = current as Record<string, unknown>;
  const after = format as Record<string, unknown>;
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (option) => !areEqual(before[option], after[option]),
  );
  const targets = changed.map((option): Target => {
    const key = `format.${option}`;
    // An option that isn't there is added, even to an animation, since it has a format already
    const optionHolder = { ...holder, props: { [key]: before[option] }, isAnimation: false };
    const isCleared = after[option] === undefined;
    // A new option goes with this text's format, rather than in a constant that it spreads in
    const isAdded = before[option] === undefined;
    const trace = traces[key] && isAdded ? withoutConstants(traces[key]) : traces[key];
    return {
      key,
      currentValue: before[option],
      value: after[option],
      isContent: !isCleared,
      isCleared,
      source: getPropertySource(
        context.runtime,
        trace,
        optionHolder,
        key,
        context.isEditingSharedCode,
      ),
    };
  });
  // An option from a constant can't be left out here without leaving it out of the constant, so
  // the format stops using the constant instead
  const isPossible = targets.every(({ isCleared, key, source }) => {
    const [edit] = source.choice?.edits ?? [];
    return isCleared
      ? traces[key]?.steps.at(-1)?.constant === null && isRemovable(edit)
      : edit !== undefined;
  });
  if (isPossible) {
    return targets;
  }
  const trace = traces["format"] && withoutConstants(traces["format"]);
  return create(getSource(context, holder, trace, current, format));
}

/** Whether a number is written out where only this text uses it, so it can be changed exactly. */
export function isPlainNumber(context: TextContext, textHolder: TextHolder): boolean {
  const number = getTextValue(textHolder.holder.props) ?? 0;
  const choice = getContentTargets(context, textHolder, number)[0]!.source.choice;
  const [edit] = choice?.edits ?? [];
  return (
    choice?.subject === null &&
    edit?.type === "offset" &&
    edit.expression.kind === "value" &&
    edit.expression.numberCode.prefix === ""
  );
}

/** The things to trace for a text object, or an animation of one, other than its properties. */
export function getTextTraceKeys(props: Record<string, unknown>): string[] {
  const hasOptions = isPlainFormat(props["format"]);
  return [TEXT_CONTENT, ...(hasOptions ? FORMAT_OPTIONS.map((option) => `format.${option}`) : [])];
}

function getSource(
  { isEditingSharedCode, runtime }: TextContext,
  holder: Holder,
  trace: PropertyTrace | undefined,
  currentValue: unknown,
  value: unknown,
): PropertySource {
  // A constant that's a number stays one, so what uses it changes to something else instead
  const isSameKind = getKind(currentValue) === getKind(value);
  return getPropertySource(
    runtime,
    trace && !isSameKind ? withoutConstants(trace) : trace,
    { ...holder, props: { content: currentValue } },
    "content",
    isEditingSharedCode,
  );
}

function getKind(value: unknown): string {
  return value == null
    ? "none"
    : typeof value === "number" || isPlainFormat(value)
      ? typeof value
      : "text";
}

/** Leaves out the code for a constant at the end of a trace, so that the code using it changes. */
function withoutConstants({ hasValue, steps }: PropertyTrace): PropertyTrace {
  const end = steps.findLastIndex(({ constant }) => constant === null) + 1;
  return { hasValue: hasValue && end > 0, steps: steps.slice(0, end) };
}
