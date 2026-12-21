import type { CallExpression } from "@babel/types";

import { TEXT_INTERPOLATORS, TextInterpolatorName } from "../shared/protocol";
import { findAnimationOption, removeAnimationOption, setAnimationOption } from "./animationOptions";
import { Located, withoutTypes } from "./ast";
import { getName } from "./bindings";
import { EditorError } from "./EditorError";
import { insertBeforeItem, removeFromList } from "./listEdits";
import { PRESENTER } from "./presenterApi";
import { removeImports } from "./removeUnused";
import type { Draft } from "./SlideCode";
import { SourceModules } from "./SourceModules";

const KEY = "interpolators";

/**
 * Changes how an animation changes text, by which of Presenter.js's text interpolators is in its
 * `interpolators`. With none, it takes them out, along with `interpolators` if nothing else is in
 * it, so the animation fades text as usual. Any other interpolators stay where they are.
 */
export function setTextInterpolator(
  draft: Draft,
  modules: SourceModules,
  call: Located<CallExpression>,
  interpolator: TextInterpolatorName | null,
): void {
  const { imports, module, output } = draft;
  const { code } = module;
  const { couldBeElsewhere, property } = findAnimationOption(call, KEY);
  if (property === undefined) {
    if (interpolator !== null) {
      const name = imports.add(PRESENTER.package, interpolator);
      setAnimationOption(draft, modules, call, KEY, `[${name}]`);
    } else if (couldBeElsewhere) {
      throw createLockError();
    }
    return;
  }

  const list = withoutTypes(property.value);
  if (list.type !== "ArrayExpression" || list.elements.some((element) => element === null)) {
    throw createLockError();
  }
  const elements = list.elements as Located[];
  const isTextInterpolator = createMatcher(draft);
  const current = elements.filter(isTextInterpolator);
  if (interpolator === null) {
    if (current.length === 0) {
      throw createLockError();
    }
    if (current.length === elements.length) {
      removeAnimationOption(draft, call, KEY);
    } else {
      removeFromList(output, code, elements, current);
    }
    removeImports(output, module, current);
    return;
  }

  const name = imports.add(PRESENTER.package, interpolator);
  const [replaced, ...others] = current;
  if (replaced !== undefined) {
    output.update(replaced.start, replaced.end, name);
    removeFromList(output, code, elements, others);
  } else if (elements[0] !== undefined) {
    // The first one that works for text is the one that's used
    insertBeforeItem(output, code, elements[0], name);
  } else {
    output.update(list.start, list.end, `[${name}]`);
  }
  const removed = current.filter(({ end, start }) => code.slice(start, end) !== name);
  removeImports(output, module, removed);
}

function createLockError(): EditorError {
  return new EditorError("This animation’s interpolators can only be changed in the code.");
}

/** Returns what checks if code is one of Presenter.js's text interpolators, however it's imported. */
function createMatcher({ module }: Draft): (node: Located) => boolean {
  const isName = (name: string | null) =>
    (TEXT_INTERPOLATORS as readonly (string | null)[]).includes(name);
  const names = new Set<string>();
  const namespaces = new Set<string>();
  for (const statement of module.ast.program.body) {
    if (statement.type !== "ImportDeclaration" || statement.source.value !== PRESENTER.package) {
      continue;
    }
    for (const specifier of statement.specifiers) {
      if (specifier.type === "ImportNamespaceSpecifier") {
        namespaces.add(specifier.local.name);
      } else if (specifier.type === "ImportSpecifier" && isName(getName(specifier.imported))) {
        names.add(specifier.local.name);
      }
    }
  }
  return (node) =>
    node.type === "Identifier"
      ? names.has(node.name)
      : node.type === "MemberExpression" &&
        node.object.type === "Identifier" &&
        namespaces.has(node.object.name) &&
        isName(getName(node.property));
}
