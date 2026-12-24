import type { CallExpression } from "@babel/types";
import MagicString from "magic-string";

import { Change } from "../shared/protocol";
import { getRenamedCode, getVariables, Located, Node } from "./ast";
import { findBinding, getName } from "./bindings";
import { copyItem, pasteItem } from "./clipboard";
import { applyChanges } from "./codeEdits";
import { getEndWithComment } from "./comments";
import { findDeclaration, findGroupChildren, getRootIdentifier } from "./declarations";
import { EditorError } from "./EditorError";
import { getUnusedName, getVariableName } from "./names";
import { isPresenterCall, PRESENTER, SLIDE_LISTS } from "./presenterApi";
import { getParent } from "./scopes";
import { Draft, getStatement, getStatementStart } from "./SlideCode";
import { SourceModule, SourceModules } from "./SourceModules";

/** The copies of variables, by the variables' names, which are `null` until they've been made. */
type CopiedNames = Map<string, string | null>;
type ReplaceChange = Extract<Change, { type: "replace" }>;

/**
 * Makes copies of objects and slides, which use copies of what's in them, so that changing a copy
 * doesn't change the original.
 */
export class Duplicator {
  constructor(private readonly modules: SourceModules) {}

  /** Returns code for a copy of each item, with changes, in which they refer to each other's copies. */
  duplicateValues(
    draft: Draft,
    items: readonly { readonly element: Located; readonly changes: Change[] }[],
  ): string[] {
    const { module } = draft;
    const elements = items.map(({ element }) => element);
    const copiedNames: CopiedNames = new Map();
    this.planCopies(module, elements, copiedNames);
    // What an item refers to is defined before it, so its copy is made first, with its own changes
    const getStart = (element: Located): number => {
      const root = getRootIdentifier(element);
      return ((root && findDeclaration(module, root)?.statement) ?? element).start;
    };
    const copies = new Map(
      [...items]
        .sort((a, b) => getStart(a.element) - getStart(b.element))
        .map(({ changes, element }) => [
          element,
          this.duplicateValue(draft, element, changes, copiedNames),
        ]),
    );
    return elements.map((element) => copies.get(element)!);
  }

  /** Notes what's going to be copied, so that what refers to it, like a line, uses the copy too. */
  private planCopies(module: SourceModule, elements: Located[], copiedNames: CopiedNames): void {
    for (const element of elements) {
      const root = getRootIdentifier(element);
      const declaration = root && findDeclaration(module, root);
      if (root === null) {
        this.planCopies(module, findGroupChildren(element), copiedNames);
      } else if (declaration !== null && !copiedNames.has(root.name)) {
        copiedNames.set(root.name, null);
        const init = declaration.declarator.init as Located;
        this.planCopies(module, findGroupChildren(init), copiedNames);
      }
    }
  }

  /**
   * Returns code for another copy of a list's item, after adding anything that it needs. Variables
   * that were already copied are used again, by the names that they have in `copiedNames`, which
   * is `null` for ones that are going to be copied too.
   */
  duplicateValue(
    draft: Draft,
    element: Located,
    changes: Change[] = [],
    copiedNames: CopiedNames = new Map(),
  ): string {
    const { module, output } = draft;
    const { code } = module;
    const root = getRootIdentifier(element);
    if (root === null) {
      return getChangedCode(
        draft,
        element,
        changes,
        this.copyChildren(draft, element, copiedNames),
      );
    }
    const suffix = code.slice(root.end, element.end);
    const copiedName = copiedNames.get(root.name);
    if (copiedName != null) {
      return copiedName + suffix;
    }
    const declaration = findDeclaration(module, root);
    if (declaration === null) {
      return this.duplicateImported(draft, element, root, copiedNames) + suffix;
    }
    const { declarator, statement } = declaration;
    const init = declarator.init as Located;
    const name = getUnusedName(module, root.name, getNames(copiedNames));
    copiedNames.set(root.name, name);
    // Objects in a group are copied too, so that the copy can be changed on its own
    const childChanges = this.copyChildren(draft, init, copiedNames);
    const value = getChangedCode(draft, init, changes, childChanges);
    const { typeAnnotation } = declarator.id as { typeAnnotation?: Located | null };
    const type = typeAnnotation ? code.slice(typeAnnotation.start, typeAnnotation.end) : "";
    const indent = /[^\S\n]*$/.exec(code.slice(0, statement.start))![0];
    const end = getEndWithComment(code, statement);
    output.appendLeft(end, `\n\n${indent}const ${name}${type} = ${value};`);
    return name + suffix;
  }

  /**
   * Returns changes that make a copy use copies of the objects in it, for a group or a slide, and
   * of others that are being copied, so that changing the copy doesn't change the original.
   */
  private copyChildren(draft: Draft, node: Located, copiedNames: CopiedNames): ReplaceChange[] {
    const { module } = draft;
    if (isPresenterCall(module, node, PRESENTER.slide)) {
      return this.copySlideObjects(draft, node as Located<CallExpression>, copiedNames);
    }
    const children = findGroupChildren(node).map(getRootIdentifier);
    return getVariables(node).flatMap((variable): ReplaceChange[] => {
      const isCopied = children.includes(variable) || copiedNames.has(variable.name);
      if (!isCopied || findDeclaration(module, variable) === null) {
        return [];
      }
      const { end, name, start } = variable;
      const newName = this.duplicateValue(draft, variable, [], copiedNames);
      const text = getRenamedCode(getParent(module, variable), name, newName);
      return [{ type: "replace", module: module.key, start, end, text }];
    });
  }

  /** Returns changes that make a slide's copy use copies of its objects, in its animations too. */
  private copySlideObjects(
    draft: Draft,
    call: Located<CallExpression>,
    copiedNames: CopiedNames,
  ): ReplaceChange[] {
    const { key } = draft.module;
    const [options] = call.arguments;
    const objects =
      options?.type === "ObjectExpression"
        ? options.properties.find(
            (property) =>
              property.type === "ObjectProperty" && getName(property.key) === SLIDE_LISTS.objects,
          )
        : undefined;
    const list = objects?.type === "ObjectProperty" ? objects.value : null;
    if (list?.type !== "ArrayExpression") {
      return [];
    }
    this.planCopies(draft.module, list.elements as Located[], copiedNames);
    for (const element of list.elements as Located[]) {
      const item = element.type === "SpreadElement" ? (element.argument as Located) : element;
      const root = getRootIdentifier(item);
      if (root === null) {
        this.copyChildren(draft, item, copiedNames);
      } else if (findDeclaration(draft.module, root) !== null) {
        this.duplicateValue(draft, root, [], copiedNames);
      }
    }
    // Animations can be of objects inside groups too, which were copied along with them
    return getVariables(call).flatMap((variable): ReplaceChange[] => {
      const { end, name, start } = variable;
      const newName = copiedNames.get(name);
      if (newName == null || findDeclaration(draft.module, variable) === null) {
        return [];
      }
      const text = getRenamedCode(getParent(draft.module, variable), name, newName);
      return [{ type: "replace", module: key, start, end, text }];
    });
  }

  /**
   * Copies an object that's defined in another file into this one, and returns its new name. Other
   * slides use the same one, so changing it wouldn't change only the copy.
   */
  private duplicateImported(
    draft: Draft,
    element: Located,
    root: Located<Extract<Node, { type: "Identifier" }>>,
    copiedNames: CopiedNames,
  ): string {
    const { imports, module, output } = draft;
    const binding = findBinding(this.modules, module, root, root.name);
    if (binding.type !== "constant" || binding.module === module || binding.accesses.length > 0) {
      throw new EditorError(
        "This object’s code is shared with other things, so it can only be duplicated in the code.",
      );
    }
    const statement = getStatement(module, element);
    const position = getStatementStart(module, statement);
    const indent = /[^\S\n]*$/.exec(module.code.slice(0, position))![0];
    const addConstant = (baseName: string, value: string) => {
      const name = getUnusedName(module, baseName, [
        ...getNames(copiedNames),
        ...imports.addedNames,
      ]);
      copiedNames.set(name, name);
      output.appendLeft(position, `const ${name} = ${value};\n\n${indent}`);
      return name;
    };
    const clip = copyItem(binding.module, binding.node);
    const value = pasteItem(module, clip, (source, name) => imports.add(source, name), {
      addConstant,
    });
    const name = addConstant(getVariableName(root.name), value);
    copiedNames.set(root.name, name);
    return name;
  }
}

function getNames(copiedNames: CopiedNames): string[] {
  return Array.from(copiedNames.values()).filter((name) => name !== null);
}

/**
 * Returns code with changes made to it, unless some of them are to code outside of it, and with
 * copies of the objects in it.
 */
function getChangedCode(
  { imports, module }: Draft,
  node: Located,
  objectChanges: Change[],
  copyChanges: ReplaceChange[],
): string {
  const isReplaced = ({ end, start }: ReplaceChange) =>
    objectChanges.some(
      (change) => change.type === "replace" && change.start <= start && end <= change.end,
    );
  const changes = [...objectChanges, ...copyChanges.filter((change) => !isReplaced(change))];
  const { code, key } = module;
  const isInside = (change: Change) =>
    change.module === key &&
    (change.type === "import" || (change.start >= node.start && change.end <= node.end));
  // Changes for the copy are planned for the original, so they're left out if they're elsewhere
  const insideChanges = changes.every(isInside)
    ? changes
    : changes.filter(
        (change) => change.type === "replace" && isInside(change) && !change.text.includes("("),
      );
  if (insideChanges.length === 0) {
    return code.slice(node.start, node.end);
  }
  const output = new MagicString(code);
  applyChanges(output, imports, module, insideChanges);
  return output.slice(node.start, node.end);
}
