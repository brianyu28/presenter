import type { CallExpression, ObjectProperty } from "@babel/types";

import { TEXT_INTERPOLATORS, TextInterpolatorName } from "../shared/protocol";
import { Located, withoutTypes } from "./ast";
import { getName } from "./bindings";
import { addProperties } from "./codeEdits";
import { EditorError } from "./EditorError";
import { removeFromList } from "./listEdits";
import { ANIMATION_OPTIONS_INDEXES, PRESENTER } from "./presenterApi";
import { removeImports } from "./removeUnused";
import type { Draft } from "./SlideCode";
import { getCalleeName, getNumber } from "./SourceModules";

const KEY = "interpolators";

/**
 * Changes how an animation changes text by putting one of Presenter.js's text interpolators first
 * in its `interpolators`, in place of any other one of them. With none, it takes them out, along
 * with `interpolators` if nothing else is in it, so the animation fades text as usual. Any other
 * interpolators stay where they are.
 */
export function setTextInterpolator(
  draft: Draft,
  call: Located<CallExpression>,
  interpolator: TextInterpolatorName | null,
): void {
  const { imports, module, output } = draft;
  const { code } = module;
  const index = ANIMATION_OPTIONS_INDEXES[getCalleeName(call.callee) ?? ""];
  const args = call.arguments as Located[];
  if (index === undefined || args.length < index) {
    throw new EditorError("This can only be changed in the code.");
  }
  const added = interpolator === null ? null : imports.add(PRESENTER.package, interpolator);
  const getText = ({ end, start }: Located) => code.slice(start, end);

  const options = args[index];
  if (options === undefined) {
    if (added !== null) {
      output.appendLeft(args.at(-1)!.end, `, { ${KEY}: [${added}] }`);
    }
    return;
  }
  const value = withoutTypes(options);
  if (value.type !== "ObjectExpression") {
    if (added === null) {
      throw new EditorError("This animation's interpolators can only be changed in the code.");
    }
    if (getNumber(value) !== null) {
      // Options can be only a duration, like `Animate(text, { text: "Hi" }, 800)`
      output.update(value.start, value.end, `{ duration: ${getText(value)}, ${KEY}: [${added}] }`);
      return;
    }
    addProperties(output, module, {
      type: "add-properties",
      module: module.key,
      target: "expression",
      start: value.start,
      end: value.end,
      path: [],
      properties: [{ key: KEY, text: `[${added}]` }],
    });
    return;
  }

  const properties = value.properties as Located[];
  const property = properties.findLast(
    (candidate): candidate is Located<ObjectProperty> =>
      candidate.type === "ObjectProperty" && getName(candidate.key) === KEY,
  );
  if (property === undefined) {
    if (added !== null) {
      addProperties(output, module, {
        type: "add-properties",
        module: module.key,
        target: "object",
        start: value.start,
        end: value.end,
        path: [],
        properties: [{ key: KEY, text: `[${added}]` }],
      });
    }
    return;
  }

  const list = withoutTypes(property.value as Located);
  if (list.type !== "ArrayExpression" || list.elements.some((element) => element === null)) {
    throw new EditorError("This animation's interpolators can only be changed in the code.");
  }
  const elements = list.elements as Located[];
  const textNames = getTextInterpolatorNames(draft);
  const removed = elements.filter(
    (element) => element.type === "Identifier" && textNames.has(element.name),
  );
  const kept = elements.filter((element) => !removed.includes(element));
  const isAlready =
    added !== null &&
    removed.length === 1 &&
    elements[0] === removed[0] &&
    getText(removed[0]!) === added;
  if (isAlready) {
    return;
  }
  if (added === null && kept.length === 0) {
    removeFromList(output, code, properties, [property]);
    removeImports(output, module, [property]);
    return;
  }
  const items = [...(added === null ? [] : [added]), ...kept.map(getText)];
  output.update(list.start, list.end, `[${items.join(", ")}]`);
  removeImports(
    output,
    module,
    removed.filter((element) => getText(element) !== added),
  );
}

/** Returns what Presenter.js's text interpolators are called in a file that imports them. */
function getTextInterpolatorNames({ module }: Draft): Set<string> {
  const names = new Set<string>();
  for (const statement of module.ast.program.body) {
    if (statement.type !== "ImportDeclaration" || statement.source.value !== PRESENTER.package) {
      continue;
    }
    for (const specifier of statement.specifiers) {
      const imported = specifier.type === "ImportSpecifier" ? getName(specifier.imported) : null;
      if ((TEXT_INTERPOLATORS as readonly (string | null)[]).includes(imported)) {
        names.add(specifier.local.name);
      }
    }
  }
  return names;
}
