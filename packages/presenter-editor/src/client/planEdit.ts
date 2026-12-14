import type { Runtime } from "../runtime/runtime";
import { Change, Expression, SiteId, SiteInfo, Source } from "../shared/protocol";
import { Holder } from "./objects";
import { HelperTarget, solveHelper } from "./solveHelper";
import { areEqual, getValueCode, simplifyNumber } from "./values";

/** A way to change the code that gives a property its value. */
type Edit =
  | { readonly type: "replace"; readonly site: SiteId; readonly expression: Expression }
  | {
      readonly type: "solve";
      readonly site: SiteId;
      readonly expression: Extract<Expression, { kind: "helper" }>;
      readonly resultKey: string | null;
    }
  | { readonly type: "add"; readonly site: SiteId; readonly path: string[] };

/** How a property gets its value, and the ways that it could be changed. */
export interface PropertySource {
  /** The code for the value, if it was found */
  readonly text: string | null;
  /** The call that gives the value */
  readonly site: SiteId | null;
  /** Changes only this object, without losing anything in the code */
  readonly direct: Edit | null;
  /** Changes a value that's used in other places too */
  readonly shared: { readonly edit: Edit; readonly label: string } | null;
  /** Changes only this object, by no longer using what's in the code */
  readonly override: Edit | null;
}

export interface Target {
  readonly key: string;
  readonly value: unknown;
  readonly source: PropertySource;
}

export interface EditOption {
  readonly label: string;
  readonly changes: Change[];
  /** The values that properties should have after the edit */
  readonly expected: Record<string, unknown>;
}

export interface EditPlan {
  /** Whether the first option can be used without asking */
  readonly isDirect: boolean;
  readonly options: EditOption[];
  /** What the properties that can't be changed directly are set to in the code */
  readonly reason: string;
}

const UNKNOWN = Symbol("unknown");
const NO_SOURCE: PropertySource = {
  text: null,
  site: null,
  direct: null,
  shared: null,
  override: null,
};

/** Constants from Presenter.js itself, which can be replaced without losing any meaning. */
const REPLACEABLE_CODE = /^(Color\(|Color\.[A-Z]+$|Anchor\.[A-Z_]+$|Alignment\.[A-Z]+$)/;

/** Finds the code that gives a property its value. */
export function getPropertySource(
  runtime: Runtime,
  infos: ReadonlyMap<SiteId, SiteInfo>,
  holder: Holder,
  key: string,
): PropertySource {
  const current = holder.props[key];
  const calls = getRelevantCalls(runtime, infos, holder);

  const getValue = (expression: Expression): unknown => {
    switch (expression.kind) {
      case "value":
        return expression.value;
      case "helper":
        return runtime.helperCalls.get(expression.site)?.result ?? UNKNOWN;
      case "reference":
        return expression.definition === null
          ? UNKNOWN
          : getValue(expression.definition.expression);
      case "other":
        return UNKNOWN;
    }
  };
  /** Returns the value that a source gives the property, along with its name in an object. */
  const getSourceValue = (source: Source): { value: unknown; resultKey: string | null } => {
    const value = getValue(source.expression);
    if (source.type === "property") {
      return { value: source.key === key ? value : UNKNOWN, resultKey: null };
    }
    if (source.type === "argument" && isLikelyArgument(key, value)) {
      return { value, resultKey: null };
    }
    const isObject = typeof value === "object" && value !== null && key in value;
    return { value: isObject ? (value as Record<string, unknown>)[key] : UNKNOWN, resultKey: key };
  };

  // Look for code that's known to have the property's current value, starting with calls that were
  // only made once
  const candidates = calls.flatMap(({ count, info, propertiesPath }) =>
    info.sources
      .map((source) => ({ count, info, source, ...getSourceValue(source) }))
      .filter(({ value }) => value !== UNKNOWN && areEqual(value, current))
      .sort((a, b) => Number(isAtPath(b.source)) - Number(isAtPath(a.source)))
      .map((candidate) => ({ ...candidate, propertiesPath })),
  );
  function isAtPath(source: Source): boolean {
    return source.type === "argument" || source.path.length === 0;
  }

  const match = candidates.find(({ count }) => count === 1) ?? candidates[0];
  if (match !== undefined) {
    const { count, info, resultKey, source } = match;
    const { expression } = source;
    const site = info.id;
    const definition = expression.kind === "reference" ? expression.definition : null;
    const edit = getEdit(site, definition?.expression ?? expression, resultKey);
    const isShared = count > 1;
    const isDefinitionShared =
      definition !== null && (definition.useCount > 1 || definition.isExported);

    const override: Edit =
      resultKey === null || source.type === "argument"
        ? { type: "replace", site, expression }
        : { type: "add", site, path: source.path };
    return {
      text: expression.text,
      site,
      direct: isShared || isDefinitionShared ? null : edit,
      shared: isShared
        ? edit && { edit, label: `Change all ${count} copies` }
        : isDefinitionShared
          ? edit && { edit, label: `Change ${definition.name} everywhere` }
          : null,
      override: isShared || (source.type === "argument" && resultKey !== null) ? null : override,
    };
  }

  // Otherwise, look for code that gives the property a value that isn't known
  for (const { count, info, propertiesPath } of calls) {
    const source = info.sources.find(
      (candidate) =>
        candidate.type === "property" &&
        candidate.key === key &&
        propertiesPath !== null &&
        candidate.path.join() === propertiesPath.join() &&
        getValue(candidate.expression) === UNKNOWN,
    );
    if (source !== undefined && count === 1) {
      const { expression } = source;
      const override: Edit = { type: "replace", site: info.id, expression };
      const direct = REPLACEABLE_CODE.test(expression.text) ? override : null;
      return { ...NO_SOURCE, text: expression.text, site: info.id, direct, override };
    }
  }

  // Otherwise, the property isn't given a value, so it can be added
  const call = calls.find(({ count, propertiesPath }) => count === 1 && propertiesPath !== null);
  if (call === undefined || holder.isAnimation) {
    return { ...NO_SOURCE, site: calls[0]?.info.id ?? null };
  }
  const add: Edit = { type: "add", site: call.info.id, path: call.propertiesPath ?? [] };
  return { ...NO_SOURCE, site: call.info.id, direct: add, override: add };
}

/**
 * Whether a plain argument that's the same as a property's value is likely to be where it comes
 * from, as in `Text("Hello")` or `createLabel("Hello", 760)`. Small numbers match too easily.
 */
function isLikelyArgument(key: string, value: unknown): boolean {
  return key === "text"
    ? typeof value === "string" || Array.isArray(value)
    : typeof value === "number" && Math.abs(value) > 1;
}

/** Returns the calls whose arguments could affect an object, starting with the innermost. */
function getRelevantCalls(runtime: Runtime, infos: ReadonlyMap<SiteId, SiteInfo>, holder: Holder) {
  let innerInfo: SiteInfo | null = null;
  const frames = runtime.framesByObject.get(holder.source) ?? [];
  return frames.flatMap(({ result, site }, index) => {
    const info = infos.get(site);
    if (info === undefined) {
      return [];
    }

    // If a call was made to get another call's arguments, the other call had no effect on it
    const isArgument =
      innerInfo !== null &&
      innerInfo.file === info.file &&
      innerInfo.start >= info.start &&
      innerInfo.end <= info.end;
    if (isArgument) {
      return [];
    }
    innerInfo = info;
    if (!info.isEditable) {
      return [];
    }

    // By convention, a component that returns a `group` takes its properties as `groupProps`
    const nestedObject = `${result}Props`;
    // A function from the project might not take an object's properties, but constructors do
    const canTakeProperties = info.hasProperties || index === 0;
    const propertiesPath =
      result === "" && canTakeProperties
        ? []
        : info.nestedObjects.includes(nestedObject)
          ? [nestedObject]
          : null;
    return [{ info, propertiesPath, count: runtime.callCounts.get(site) ?? 1 }];
  });
}

function getEdit(site: SiteId, expression: Expression, resultKey: string | null): Edit | null {
  switch (expression.kind) {
    case "helper":
      return { type: "solve", site, expression, resultKey };
    case "value":
      return resultKey === null ? { type: "replace", site, expression } : null;
    default:
      return null;
  }
}

/** Works out how to give an object's properties new values, which can have more than one answer. */
export function planEdit(runtime: Runtime, targets: Target[], tolerance: number): EditPlan {
  const createOption = (
    label: string,
    getTargetEdit: (source: PropertySource) => Edit | null | undefined,
  ): EditOption | null => {
    const edits = targets.map(({ source }) => getTargetEdit(source) ?? null);
    const result = edits.includes(null)
      ? null
      : getChanges(runtime, targets, edits as Edit[], tolerance);
    return result && { label, ...result };
  };

  const direct = createOption("Change", ({ direct }) => direct);
  if (direct !== null) {
    return { isDirect: true, options: [direct], reason: "" };
  }

  const sharedLabels = new Set(
    targets.flatMap(({ source }) => (source.direct === null && source.shared?.label) || []),
  );
  const reason = targets
    .filter(({ source }) => source.direct === null)
    .map(({ key, source }) => `${key} is ${source.text ?? "set elsewhere"}`)
    .join(", and ");
  const options = [
    createOption([...sharedLabels].join(" and "), ({ direct, shared }) => direct ?? shared?.edit),
    createOption(
      sharedLabels.size > 0 ? "Change only this object" : "Use a fixed value instead",
      ({ direct, override }) => direct ?? override,
    ),
  ].filter((option) => option !== null);
  return { isDirect: false, options, reason };
}

function getChanges(
  runtime: Runtime,
  targets: Target[],
  edits: Edit[],
  tolerance: number,
): Omit<EditOption, "label"> | null {
  const changes: Change[] = [];
  const expected: Record<string, unknown> = {};
  const helpers = new Map<
    string,
    { edit: Extract<Edit, { type: "solve" }>; keys: string[]; targets: HelperTarget[] }
  >();

  for (const [index, { key, value: exactValue }] of targets.entries()) {
    const edit = edits[index]!;
    const value =
      typeof exactValue === "number" && edit.type !== "solve"
        ? simplifyNumber(exactValue, Math.min(tolerance, 0.5))
        : exactValue;
    if (edit.type === "solve") {
      if (typeof value !== "number") {
        return null;
      }
      // A helper that gives several properties is solved for all of them at once
      const id = edit.expression.site;
      const helper = helpers.get(id) ?? { edit, keys: [], targets: [] };
      helper.keys.push(key);
      helper.targets.push({ key: edit.resultKey, value });
      helpers.set(id, helper);
      continue;
    }

    const code = getValueCode(key, value);
    if (code === null) {
      return null;
    }
    expected[key] = value;
    changes.push(
      ...code.imports.map((name) => ({ type: "import" as const, site: edit.site, name })),
    );
    if (edit.type === "replace") {
      const { end, start } = edit.expression;
      changes.push({ type: "replace", site: edit.site, start, end, text: code.text });
    } else {
      changes.push({
        type: "add-properties",
        site: edit.site,
        path: edit.path,
        properties: [{ key, text: code.text }],
      });
    }
  }

  for (const { edit, keys, targets: helperTargets } of helpers.values()) {
    const helperCall = runtime.helperCalls.get(edit.expression.site);
    const { args } = edit.expression;
    const solution =
      helperCall &&
      solveHelper(
        helperCall,
        args.map(({ value }) => value),
        helperTargets,
        tolerance,
      );
    if (!helperCall || !solution) {
      return null;
    }

    for (const [index, { end, start, value }] of args.entries()) {
      if (solution[index] !== value) {
        changes.push({
          type: "replace",
          site: edit.site,
          start,
          end,
          text: String(solution[index]),
        });
      }
    }
    const result = helperCall.call(...solution);
    for (const [index, { key: resultKey }] of helperTargets.entries()) {
      expected[keys[index]!] =
        resultKey === null ? result : (result as Record<string, unknown>)[resultKey];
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
      change.type === "replace"
        ? `${change.site.split(":")[0]}:${change.start}`
        : change.type === "import"
          ? `${change.site.split(":")[0]}:${change.name}`
          : `${change.site}:${change.path.join()}`;
    const other = merged.get(id);
    if (other?.type === "add-properties" && change.type === "add-properties") {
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
