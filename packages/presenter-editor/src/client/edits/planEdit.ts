import type { TextContent } from "presenter";

import type { Runtime } from "../../runtime/runtime";
import {
  Change,
  Expression,
  ModuleKey,
  NumberCode,
  PropertyTrace,
  SiteId,
  TraceStep,
} from "../../shared/protocol";
import { Holder } from "../session/objects";
import { getTextValue } from "../text/numberText";
import { HelperTarget, solveHelper } from "./solveHelper";
import { areEqual, simplifyNumber } from "../values";
import { getTextCode, getValueCode, isPlainCode, isPresenterConstant } from "./valueCode";

/** A way to change the code that gives a property its value. */
type Edit = { readonly module: ModuleKey } & (
  | { readonly type: "replace"; readonly expression: Expression }
  /** Changes a number in the code, or adds one to the end of it, like `LEFT + 40` */
  | {
      readonly type: "offset";
      readonly expression: Expression;
      /** Whether the code could be replaced without affecting anything else */
      readonly canReplace: boolean;
    }
  /** Changes the arguments of a function like `position(0.5, 0.5)` */
  | {
      readonly type: "solve";
      readonly expression: Extract<Expression, { kind: "helper" }>;
      readonly resultKey: string | null;
    }
  | Extract<TraceStep["action"], { type: "add" }>
);

/** Something in a library that other presentations could be using. */
interface LibraryItem {
  readonly library: string;
  readonly module: ModuleKey;
  readonly name: string;
}

type TextLines = Exclude<TextContent, string>;

interface Choice {
  /** The ways to make the change, starting with the best */
  readonly edits: Edit[];
  /** What would change, like the name of a constant, or null if it's only the object */
  readonly subject: string | null;
  /** How many copies of the object change */
  readonly copyCount: number;
  readonly item: LibraryItem | null;
}

/** How a property gets its value, and how it could be changed. */
export interface PropertySource {
  /** The code for the value, if there is any */
  readonly text: string | null;
  /** The call that the code is part of */
  readonly site: SiteId | null;
  /** Changes as little else as possible, or is null if there isn't a way to change the property */
  readonly choice: Choice | null;
  /** Changes something that's used in more places */
  readonly alternative: Choice | null;
  /** The library that the property comes from, if it can't be changed without changing that */
  readonly lock: { readonly library: string; readonly isEditable: boolean } | null;
}

export interface Target {
  readonly key: string;
  readonly currentValue: unknown;
  readonly value: unknown;
  readonly source: PropertySource;
}

export interface PlannedEdit {
  readonly changes: Change[];
  /** The values that properties should have after the edit */
  readonly expected: Record<string, unknown>;
  /** What changes other than the object, if anything does */
  readonly subject: string;
  /** What changes in libraries */
  readonly items: LibraryItem[];
  /** Code that's lost, since it's replaced with a fixed value */
  readonly replacedCode: string | null;
}

export interface EditSettings {
  /** How far from the intended values that an edit can be, so that code has rounder numbers */
  readonly tolerance: number;
  /** Whether the edit is a movement from the current values, rather than to exact ones */
  readonly isRelative: boolean;
  /** Whether the edit is from dragging objects to move them */
  readonly isMovement?: boolean;
}

export const DRAG_SETTINGS: EditSettings = { tolerance: 2, isRelative: true, isMovement: true };
/** Resizing already chooses values that are round. */
export const RESIZE_SETTINGS: EditSettings = { tolerance: 0.005, isRelative: true };
export const INPUT_SETTINGS: EditSettings = { tolerance: 0.005, isRelative: false };

const NO_SOURCE: PropertySource = {
  text: null,
  site: null,
  choice: null,
  alternative: null,
  lock: null,
};

/**
 * Works out how a property could be changed, given the code that its value comes from. Libraries
 * are only changed if `isEditingSharedCode` is set, and otherwise lock what comes from them.
 */
export function getPropertySource(
  runtime: Runtime,
  trace: PropertyTrace | undefined,
  holder: Holder,
  key: string,
  isEditingSharedCode: boolean,
): PropertySource {
  const found = trace && findValue(runtime, trace, holder.props[key]);
  // An animation sets properties that aren't in its code by itself, such as when fading in
  if (!found || (found.value === null && holder.isAnimation)) {
    return NO_SOURCE;
  }

  const { steps, value } = found;
  const isNumber = typeof holder.props[key] === "number";
  const getCount = ({ site }: TraceStep) => runtime.callCounts.get(site) ?? 1;
  const isShared = ({ constant }: TraceStep) => constant?.isShared === true;
  const isSpecific = (step: TraceStep) =>
    getCount(step) === 1 && step.component === null && !isShared(step);
  const createChoice = (step: TraceStep, fallback?: TraceStep): Choice | null => {
    const edits = [step, ...(fallback ? [fallback] : [])].flatMap((other) =>
      getEdits(other, isNumber, isSpecific(other)),
    );
    const subject = isShared(step)
      ? `${step.constant!.name} everywhere`
      : getCount(step) === 1 && step.component !== null
        ? `all of ${step.component}`
        : null;
    const copyCount = isShared(step) ? 1 : getCount(step);
    return edits.length === 0 ? null : { edits, subject, copyCount, item: null };
  };

  const allSteps = value === null ? steps : [...steps, value];
  const ownSteps = allSteps.filter(({ isEditable, library }) => library === null && isEditable);
  const ownCode = ownSteps.filter(({ action }) => action.type === "replace");
  const textStep =
    ownCode.findLast((step) => step.constant === null && !isSpread(step)) ?? ownCode[0] ?? value;
  const base = {
    ...NO_SOURCE,
    text: textStep?.action.type === "replace" ? textStep.action.expression.text : null,
    site: (textStep ?? ownSteps[0] ?? steps.at(-1))?.site ?? null,
  };

  if (isEditingSharedCode) {
    const choices = getLibraryChoices(steps, value, isNumber);
    if (choices.length > 0) {
      return { ...base, choice: choices[0]!, alternative: choices[1] ?? null };
    }
  }

  // The last step is the furthest from where the object is created, so is the most specific to it
  const isOwnValue = value !== null && ownSteps.includes(value);
  const objectStep = ownSteps.findLast((step) => step !== value && isSpecific(step));
  const specificStep = isOwnValue && isSpecific(value) ? value : objectStep;
  if (specificStep !== undefined) {
    const isSharedValue = isOwnValue && specificStep !== value && isShared(value);
    const alternative = isSharedValue && canChangeInPlace(value) ? createChoice(value) : null;
    return { ...base, choice: createChoice(specificStep, objectStep), alternative };
  }

  // Every copy changes together, so it has to be something that affects each of them equally
  const copySteps = ownSteps.filter(
    (step) => !isShared(step) && (value === null || step.action.type === "replace"),
  );
  const fewestCopies = Math.min(...copySteps.map(getCount));
  const copyStep = copySteps.findLast((step) => getCount(step) === fewestCopies);
  const copyChoice = copyStep ? createChoice(copyStep) : null;
  const constantChoice =
    isOwnValue && isShared(value) && canChangeInPlace(value) ? createChoice(value) : null;
  if (copyChoice !== null || constantChoice !== null) {
    return {
      ...base,
      choice: copyChoice ?? constantChoice,
      alternative: copyChoice === null ? null : constantChoice,
    };
  }

  const libraryStep = (value ?? steps.at(-1))?.library ? (value ?? steps.at(-1)) : undefined;
  return {
    ...base,
    lock: libraryStep
      ? {
          library: libraryStep.library!,
          isEditable: getLibraryChoices(steps, value, isNumber).length > 0,
        }
      : null,
  };
}

/** Works out how an animation could change a property that it doesn't yet. */
export function getNewPropertySource(
  runtime: Runtime,
  trace: PropertyTrace | undefined,
): PropertySource {
  const step = trace?.steps.findLast(
    ({ action, constant, isEditable, library }) =>
      action.type === "add" && library === null && isEditable && constant?.isShared !== true,
  );
  if (step === undefined) {
    return NO_SOURCE;
  }
  const copyCount = runtime.callCounts.get(step.site) ?? 1;
  const choice = { edits: getEdits(step, false, false), subject: null, copyCount, item: null };
  return { ...NO_SOURCE, site: step.site, choice };
}

/**
 * Returns what a property is compared with to find the code that gives it its value. A text
 * object's first argument gives its number if it's a number, like `Text(85)`, or else its text, so
 * either property can change it, which turns text into a number or back.
 */
export function getContentHolder(
  holder: Holder,
  key: string,
  traces: Record<string, PropertyTrace> | undefined,
): Holder {
  if (holder.isAnimation || traces?.[key]?.isContent !== true || !["text", "value"].includes(key)) {
    return holder;
  }
  const { props } = holder;
  // Unless the number is set in the text's props, the first argument could be what gives it
  const isValueContent = traces["value"]?.isContent === true;
  const content = isValueContent ? (getTextValue(props) ?? props["text"]) : props["text"];
  return { ...holder, props: { ...props, [key]: content } };
}

/** Properties of text objects that are left out of the code, rather than written as `null`. */
const REMOVABLE_TEXT_KEYS = new Set(["value", "format"]);

/**
 * Removes a text's number or its format from its props when it no longer has one, rather than
 * writing `value: null` or `format: null`, which is what they are when they're left out.
 */
export function withRemovals(edit: PlannedEdit, targets: Target[]): PlannedEdit {
  let { changes } = edit;
  for (const { key, source, value } of targets) {
    const removal =
      value === null && REMOVABLE_TEXT_KEYS.has(key) && source.text !== null
        ? getRemoval(source, source.text)
        : null;
    const index = changes.findIndex(
      (change) =>
        change.type === "replace" &&
        removal?.type === "remove-property" &&
        change.module === removal.module &&
        change.start === removal.start &&
        change.end === removal.end,
    );
    if (removal !== null && index !== -1) {
      changes = changes.with(index, removal);
    }
  }
  return { ...edit, changes };
}

/** Returns a change that removes a property, if its value is written out where it's set. */
export function getRemoval({ choice }: PropertySource, value: string): Change | null {
  const [edit] = choice?.edits ?? [];
  if (
    choice?.subject !== null ||
    choice.copyCount > 1 ||
    (edit?.type !== "offset" && edit?.type !== "replace") ||
    edit.expression.text !== value
  ) {
    return null;
  }
  const { end, start } = edit.expression;
  return { type: "remove-property", module: edit.module, start, end };
}

/** Returns ways to change a property by changing a library, starting with a component in it. */
function getLibraryChoices(
  steps: TraceStep[],
  value: TraceStep | null,
  isNumber: boolean,
): Choice[] {
  const createChoice = (step: TraceStep | undefined, name: string | null): Choice[] => {
    const edits = step?.isEditable ? getEdits(step, isNumber, false) : [];
    if (step === undefined || edits.length === 0) {
      return [];
    }
    const library = step.library ?? "";
    const item = { library, module: step.module, name: name ?? "" };
    return [{ edits, subject: `${name ?? "this"} in ${library}`, copyCount: 1, item }];
  };

  if (value === null) {
    // Adding to a shared constant would give the property to objects that have nothing to do with it
    const lastStep = steps.findLast(({ constant }) => constant?.isShared !== true);
    return lastStep?.library ? createChoice(lastStep, lastStep.owner) : [];
  }
  if (value.library === null) {
    return [];
  }
  if (!isGlobalConstant(value)) {
    return createChoice(value, value.owner);
  }

  // A component that uses a constant could use something else instead
  const { name, user } = value.constant!;
  const componentStep = steps.findLast(
    ({ constant, library, module, owner }) =>
      library !== null && constant === null && module === user.module && owner === user.owner,
  );
  return [
    ...createChoice(componentStep, componentStep?.owner ?? null),
    ...(canChangeInPlace(value) ? createChoice(value, name) : []),
  ];
}

/** Returns the edits that a step allows, starting with the best. */
function getEdits({ action, module }: TraceStep, isNumber: boolean, canReplace: boolean): Edit[] {
  if (action.type === "add") {
    return [{ ...action, module }];
  }
  const { expression, spreadKey } = action;
  const solveEdits: Edit[] =
    expression.kind === "helper" && isNumber
      ? [{ type: "solve", module, expression, resultKey: spreadKey }]
      : [];
  if (spreadKey !== null) {
    return solveEdits;
  }
  if (isNumber) {
    return [...solveEdits, { type: "offset", module, expression, canReplace }];
  }
  return canReplace || isReplaceable(expression) ? [{ type: "replace", module, expression }] : [];
}

/** Whether code is a value that can be changed, rather than a calculation of one. */
function canChangeInPlace({ action }: TraceStep): boolean {
  return (
    action.type === "replace" &&
    (action.expression.kind === "helper" || isReplaceable(action.expression))
  );
}

function isReplaceable({ kind, text }: Expression): boolean {
  return kind === "value" || kind === "text" || isPresenterConstant(text);
}

/**
 * Finds which step gives a property its current value, if any do, and the steps before it, where
 * the value could be replaced. Returns null if the code doesn't explain the value.
 */
function findValue(
  runtime: Runtime,
  { hasValue, steps }: PropertyTrace,
  current: unknown,
): { steps: TraceStep[]; value: TraceStep | null } | null {
  const previousSteps: TraceStep[] = [];
  // Only the last result of a helper is known, which might have been for a different object
  const isResult = (site: SiteId, value: unknown) =>
    areEqual(value, current) || (runtime.callCounts.get(site) ?? 1) > 1;
  // Code that might give the value, which can only be known by running it
  let possible: { steps: TraceStep[]; value: TraceStep } | null = null;

  for (const [index, step] of steps.entries()) {
    const { action } = step;
    const isLast = hasValue && index === steps.length - 1;
    if (action.type === "replace" && action.spreadKey !== null) {
      const { expression, spreadKey } = action;
      const result =
        expression.kind === "helper" ? runtime.helperCalls.get(expression.site)?.result : undefined;
      if (result === undefined) {
        possible ??= { steps: [...previousSteps], value: step };
      } else if (typeof result === "object" && result !== null && spreadKey in result) {
        const value = (result as Record<string, unknown>)[spreadKey];
        return expression.kind === "helper" && isResult(expression.site, value)
          ? { steps: previousSteps, value: step }
          : possible;
      }
    } else if (action.type === "replace" && isLast) {
      const { expression } = action;
      const found = { steps: previousSteps, value: step };
      if (expression.kind === "value") {
        return areEqual(expression.value, current) ? found : possible;
      }
      const result =
        expression.kind === "helper" ? runtime.helperCalls.get(expression.site)?.result : undefined;
      return expression.kind === "helper" && result !== undefined
        ? isResult(expression.site, result)
          ? found
          : possible
        : (possible ?? found);
    } else {
      previousSteps.push(step);
    }
  }
  return possible ?? { steps: previousSteps, value: null };
}

function isSpread({ action }: TraceStep): boolean {
  return action.type === "replace" && action.spreadKey !== null;
}

/** Whether code is for a constant of its own, rather than one within a component. */
function isGlobalConstant({ constant, owner }: TraceStep): boolean {
  return constant !== null && constant.name.split(".")[0] === owner;
}

/** Works out how to give an object's properties new values, or returns null if there isn't a way. */
export function planEdit(
  runtime: Runtime,
  targets: Target[],
  settings: EditSettings,
): { edit: PlannedEdit; alternative: PlannedEdit | null } | null {
  const edit = planChoices(
    runtime,
    targets,
    targets.map(({ source }) => source.choice),
    settings,
  );
  const hasAlternative = targets.some(({ source }) => source.alternative !== null);
  const alternative = hasAlternative
    ? planChoices(
        runtime,
        targets,
        targets.map(({ source }) => source.alternative ?? source.choice),
        settings,
      )
    : null;
  return edit && { edit, alternative };
}

function planChoices(
  runtime: Runtime,
  targets: Target[],
  maybeChoices: (Choice | null)[],
  settings: EditSettings,
): PlannedEdit | null {
  const choices = maybeChoices.filter((choice) => choice !== null);
  if (choices.length < targets.length) {
    return null;
  }

  const attemptCount = Math.max(...choices.map(({ edits }) => edits.length));
  for (let attempt = 0; attempt < attemptCount; attempt++) {
    const edits = choices.map((choice) => choice.edits[attempt] ?? choice.edits.at(-1)!);
    const result = getChanges(runtime, targets, edits, settings);
    if (result !== null) {
      const copyCount = Math.max(...choices.map((choice) => choice.copyCount));
      const subjects = choices.flatMap(({ subject }) => subject ?? []);
      const items = choices.flatMap(({ item }) => item ?? []);
      return {
        ...result,
        subject: joinWords(copyCount > 1 ? [...subjects, `all ${copyCount} copies`] : subjects),
        items: [...new Map(items.map((item) => [`${item.module}:${item.name}`, item])).values()],
        replacedCode: getReplacedCode(edits),
      };
    }
  }
  return null;
}

/** Returns code that's more than a name, and that an edit would replace with a fixed value. */
function getReplacedCode(edits: Edit[]): string | null {
  for (const edit of edits) {
    if (edit.type === "replace") {
      const { expression } = edit;
      // Code that's only a value, like a format's options, isn't lost when it's replaced
      const isLost = !isReplaceable(expression) && !isPlainCode(expression.text);
      if (isLost && !/^[\w$.]+$/.test(expression.text)) {
        return expression.text;
      }
    }
  }
  return null;
}

function joinWords(words: string[]): string {
  const uniqueWords = [...new Set(words)];
  // Says where things are once, like "everywhere", after everything that it applies to
  const suffix = / (everywhere|in .+)$/.exec(uniqueWords[0] ?? "")?.[0] ?? "";
  if (
    suffix !== "" &&
    uniqueWords.length > 1 &&
    uniqueWords.every((word) => word.endsWith(suffix))
  ) {
    return joinWords(uniqueWords.map((word) => word.slice(0, -suffix.length))) + suffix;
  }
  const lastWord = uniqueWords.pop() ?? "";
  return uniqueWords.length === 0 ? lastWord : `${uniqueWords.join(", ")} and ${lastWord}`;
}

/** Returns code for a number with a different value at the end of it. */
function getNumberText({ prefix }: NumberCode, value: number): string {
  if (prefix === "") {
    return String(value);
  }
  return value === 0 ? prefix : `${prefix} ${value < 0 ? "-" : "+"} ${Math.abs(value)}`;
}

function getChanges(
  runtime: Runtime,
  targets: Target[],
  edits: Edit[],
  { isRelative, tolerance }: EditSettings,
): Pick<PlannedEdit, "changes" | "expected"> | null {
  const changes: Change[] = [];
  const expected: Record<string, unknown> = {};
  const valueTolerance = Math.min(tolerance, 0.5);
  const helpers = new Map<
    string,
    {
      edit: Extract<Edit, { type: "solve" }>;
      targets: { key: string; currentValue: number; resultKey: string | null; change: number }[];
    }
  >();
  const replace = (
    { module, expression }: { module: ModuleKey; expression: Expression },
    text: string,
  ) => {
    const { end, shorthand, start } = expression;
    const prefix = shorthand === null ? "" : `${shorthand}: `;
    changes.push({ type: "replace", module, start, end, text: prefix + text });
  };

  for (const [index, { currentValue, key, value: exactValue }] of targets.entries()) {
    const edit = edits[index]!;
    const isNumberChange = typeof exactValue === "number" && typeof currentValue === "number";
    // A number that's only itself can become something else, like null for a size that fits
    const isNumberReplaced = edit.type === "offset" && edit.canReplace && !isNumberChange;
    if ((edit.type === "solve" || edit.type === "offset") && !isNumberReplaced) {
      if (!isNumberChange) {
        return null;
      }
      const change = exactValue - currentValue;
      if (edit.type === "solve") {
        // A helper that gives several properties is solved for all of them at once
        const { resultKey } = edit;
        const helper = helpers.get(edit.expression.site) ?? { edit, targets: [] };
        helper.targets.push({ key, currentValue, resultKey, change });
        helpers.set(edit.expression.site, helper);
        continue;
      }

      const { numberCode } = edit.expression;
      const isCalculated = numberCode.prefix !== "";
      // Typing a number into something like `LEFT` should give that number
      if (isRelative || !edit.canReplace || !isCalculated || numberCode.value !== 0) {
        const number = simplifyNumber(numberCode.value + change, valueTolerance);
        expected[key] = currentValue + number - numberCode.value;
        replace(edit, getNumberText(numberCode, number));
        continue;
      }
    }

    const value =
      typeof exactValue === "number" ? simplifyNumber(exactValue, valueTolerance) : exactValue;
    const textCode =
      edit.type === "replace" && edit.expression.kind === "text" && Array.isArray(value)
        ? { content: currentValue, lines: edit.expression.lines }
        : null;
    const code =
      textCode === null ? getValueCode(key, value) : getTextCode(value as TextLines, textCode);
    if (code === null) {
      return null;
    }
    expected[key] = value;
    changes.push(
      ...code.imports.map((name) => ({ type: "import" as const, module: edit.module, name })),
    );
    if (edit.type === "add") {
      const { end, module, path, start, target } = edit;
      const properties = [{ key: edit.key, text: code.text }];
      changes.push({ type: "add-properties", module, target, start, end, path, properties });
    } else {
      replace(edit, code.text);
    }
  }

  for (const { edit, targets: helperTargets } of helpers.values()) {
    const helperCall = runtime.helperCalls.get(edit.expression.site);
    if (helperCall === undefined) {
      return null;
    }
    // Only the number at the end of each argument changes
    const numbers = edit.expression.args.map(({ numberCode }) => numberCode.value);
    const call = (...newNumbers: number[]) =>
      helperCall.call(
        ...helperCall.args.map((arg, index) => arg - numbers[index]! + newNumbers[index]!),
      );
    const getResult = (result: unknown, resultKey: string | null) =>
      (resultKey === null ? result : (result as Record<string, unknown>)[resultKey]) as number;

    const solverTargets = helperTargets.map(({ change, resultKey }): HelperTarget => ({
      key: resultKey,
      value: getResult(helperCall.result, resultKey) + change,
    }));
    const solution = solveHelper({ call }, numbers, solverTargets, tolerance);
    if (solution === null) {
      return null;
    }
    for (const [index, { end, numberCode, start }] of edit.expression.args.entries()) {
      if (solution[index] !== numberCode.value) {
        const text = getNumberText(numberCode, solution[index]!);
        changes.push({ type: "replace", module: edit.module, start, end, text });
      }
    }
    const result = call(...solution);
    for (const { currentValue, key, resultKey } of helperTargets) {
      const change = getResult(result, resultKey) - getResult(helperCall.result, resultKey);
      expected[key] = currentValue + change;
    }
  }

  const merged = mergeChanges(changes);
  return merged && { changes: merged, expected };
}

/** Combines properties added to the same object. Returns null if changes contradict each other. */
function mergeChanges(changes: Change[]): Change[] | null {
  const merged = new Map<string, Change>();
  for (const change of changes) {
    const id =
      change.type === "replace" || change.type === "remove-property"
        ? `${change.module}:${change.start}`
        : change.type === "import"
          ? `${change.module}:${change.name}`
          : // Only objects can have more than one set of properties added to them
            `${change.module}:${change.target}:${change.start}:${change.target === "object" ? change.path.join() : ""}`;
    const other = merged.get(id);
    if (other?.type === "add-properties" && change.type === "add-properties") {
      if (other.path.join() !== change.path.join()) {
        return null;
      }
      merged.set(id, { ...other, properties: [...other.properties, ...change.properties] });
    } else if (
      other?.type === "replace" &&
      change.type === "replace" &&
      other.text !== change.text
    ) {
      return null;
    } else {
      merged.set(id, change);
    }
  }
  return [...merged.values()];
}
