import path from "path";

import type { ImportDeclaration } from "@babel/types";

import { Clip, ClipDefinition, ClipImport, ClipName } from "../shared/protocol";
import { Located, Node, walk, withoutTypes } from "./ast";
import { getAncestors, getDeclaredNames, getName } from "./bindings";
import { findDeclaration, findGroupChildren, getRootIdentifier } from "./declarations";
import { EditorError } from "./EditorError";
import { getCalleeName, SourceModule } from "./SourceModules";

/**
 * Returns code for an item in a list of objects that works on its own, along with what it needs
 * to import and the names from its file that it uses.
 */
export function copyItem(
  module: SourceModule,
  element: Located,
  copying = new Set<string>(),
): Clip {
  if (element.type === "SpreadElement") {
    throw new EditorError("This is created along with other objects, so it can't be copied.");
  }
  const { code } = module;
  // An object that's made before the list only has its name in the list
  const root = getRootIdentifier(element);
  const declaration = root && findDeclaration(module, root);
  const node = (declaration?.declarator.init as Located | undefined) ?? withoutTypes(element);
  const suffix = declaration && root ? code.slice(root.end, element.end) : "";
  const text = code.slice(node.start, node.end) + suffix;

  const innerNames = getInnerNames(node);
  const names: ClipName[] = [];
  walk(node, (child, parent) => {
    if (child.type === "Identifier" && isReference(child, parent) && !innerNames.has(child.name)) {
      const { end, start } = child as Located;
      const isShorthand = parent?.type === "ObjectProperty" && parent.shorthand;
      names.push({
        name: child.name,
        start: start - node.start,
        end: end - node.start,
        isShorthand,
      });
    }
  });

  const imports: ClipImport[] = [];
  const localNames = new Set<string>();
  const scopes = getAncestors(module, node).slice(1);
  for (const name of new Set(names.map(({ name }) => name))) {
    if (scopes.some((scope) => declaresInScope(scope, name))) {
      throw new EditorError(
        `This uses “${name}”, which is only defined in this slide's code, so it can't be copied.`,
      );
    }
    const found = findImport(module, name);
    if (found !== null) {
      imports.push(found);
    } else if (
      module.ast.program.body.some((statement) => getDeclaredNames(statement).includes(name))
    ) {
      localNames.add(name);
    }
  }
  // Constants are copied too, in case they're gone by the time that this is pasted, like after cutting
  const objectNames = new Set(
    findGroupChildren(node).flatMap((child) => getRootIdentifier(child)?.name ?? []),
  );
  const definitions: ClipDefinition[] = [];
  for (const name of localNames) {
    const declaration = findDeclaration(module, {
      type: "Identifier",
      name,
      start: module.code.length,
      end: module.code.length,
    } as Located);
    const init = declaration?.declarator.init as Located | undefined;
    if (
      init !== undefined &&
      declaration?.declarator.id.type === "Identifier" &&
      !copying.has(name)
    ) {
      copying.add(name);
      const clip = copyItem(module, init, copying);
      definitions.push({ name, clip, isObject: objectNames.has(name) });
    }
  }
  const definedNames = new Set(definitions.map(({ name }) => name));
  const callee = node.type === "CallExpression" ? getCalleeName(node.callee) : null;
  return {
    text,
    definitions,
    names: names.filter(
      ({ name }) => imports.some(({ local }) => local === name) || definedNames.has(name),
    ),
    imports,
    file: module.file,
    localNames: [...localNames],
    label: callee ?? "object",
  };
}

/**
 * Returns a copied item's code for another file, importing what it needs, or throws if it uses
 * something that's only in the file that it came from.
 */
export function pasteItem(
  module: SourceModule,
  clip: Clip,
  addImport: (source: string, name: string) => string,
  {
    addConstant = (name) => name,
    position = Infinity,
  }: {
    /** Adds a constant that the code needs, and returns its name */
    addConstant?: (name: string, code: string) => string;
    /** Where the code goes, which what it uses from the file has to be defined before */
    position?: number;
  } = {},
): string {
  const localNames = new Map<string, string>();
  const isSameFile = clip.file === module.file;
  for (const definition of clip.definitions) {
    const { clip: definitionClip, isObject, name } = definition;
    const declaration = isSameFile ? findTopLevel(module, name) : null;
    // A group's copy has copies of what's in it, so that changing them doesn't change the original
    if (!isObject && declaration !== null) {
      if (declaration.statement.start > position) {
        throw new EditorError(
          `This uses “${name}”, which is defined after this slide in the code, so it can't be pasted here.`,
        );
      }
      continue;
    }
    if (!isObject && !isSameFile) {
      throw new EditorError(
        `This uses “${name}”, which is defined in ${path.basename(clip.file)}, so it can only be pasted on slides from that file.`,
      );
    }
    const code = pasteItem(module, definitionClip, addImport, { addConstant, position });
    localNames.set(name, addConstant(name, code));
  }
  const missingName = clip.localNames.find(
    (name) =>
      !localNames.has(name) &&
      (!isSameFile || findTopLevel(module, name) === null) &&
      !clip.definitions.some((definition) => definition.name === name),
  );
  if (missingName !== undefined) {
    throw new EditorError(
      isSameFile
        ? `This uses “${missingName}”, which isn't in the code anymore, so it can't be pasted.`
        : `This uses “${missingName}”, which is defined in ${path.basename(clip.file)}, so it can only be pasted on slides from that file.`,
    );
  }
  for (const { imported, local, source } of clip.imports) {
    const from = path.isAbsolute(source) ? getRelativeSource(module.file, source) : source;
    localNames.set(
      local,
      imported === "*" ? findNamespace(module, from, local) : addImport(from, imported),
    );
  }
  let text = clip.text;
  for (const { end, isShorthand, name, start } of clip.names.toSorted(
    (a, b) => b.start - a.start,
  )) {
    const newName = localNames.get(name) ?? name;
    if (newName !== name) {
      text =
        text.slice(0, start) + (isShorthand ? `${name}: ${newName}` : newName) + text.slice(end);
    }
  }
  return text;
}

/** Whether an identifier refers to a variable, rather than being something like a property's name. */
function isReference(node: Node, parent: Node | null): boolean {
  if (parent === null) {
    return true;
  }
  switch (parent.type) {
    case "MemberExpression":
    case "OptionalMemberExpression":
      return parent.object === node || parent.computed;
    case "ObjectProperty":
      return parent.value === node || parent.computed;
    case "ObjectMethod":
    case "ClassMethod":
    case "ClassProperty":
      return parent.computed && parent.key === node;
    case "TSTypeReference":
    case "TSQualifiedName":
    case "TSPropertySignature":
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
      return false;
    default:
      return true;
  }
}

/** Returns the names that code declares itself, like the parameters of a function in it. */
function getInnerNames(node: Node): Set<string> {
  const names = new Set<string>();
  const addPattern = (pattern: Node) =>
    walk(pattern, (child, parent) => {
      if (
        child.type === "Identifier" &&
        (parent?.type !== "ObjectProperty" || parent.value === child)
      ) {
        names.add(child.name);
      }
      // Default values aren't declarations
      return child.type !== "AssignmentPattern" || void addPattern(child.left);
    });
  walk(node, (child) => {
    if (
      child.type === "ArrowFunctionExpression" ||
      child.type === "FunctionExpression" ||
      child.type === "FunctionDeclaration"
    ) {
      child.params.forEach(addPattern);
    } else if (child.type === "VariableDeclarator") {
      addPattern(child.id);
    } else if (child.type === "CatchClause" && child.param) {
      addPattern(child.param);
    }
  });
  return names;
}

/** Whether a block or function that contains the item declares a name. */
function declaresInScope(scope: Node, name: string): boolean {
  if (
    scope.type === "ArrowFunctionExpression" ||
    scope.type === "FunctionExpression" ||
    scope.type === "FunctionDeclaration"
  ) {
    const params = new Set<string>();
    for (const param of scope.params) {
      walk(param, (child) => void (child.type === "Identifier" && params.add(child.name)));
    }
    return params.has(name);
  }
  if (scope.type === "BlockStatement") {
    return scope.body.some((statement) => getDeclaredNames(statement).includes(name));
  }
  return false;
}

function findImport(module: SourceModule, name: string): ClipImport | null {
  for (const statement of module.ast.program.body) {
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") {
      continue;
    }
    for (const specifier of (statement as ImportDeclaration).specifiers) {
      if (specifier.local.name !== name) {
        continue;
      }
      const imported =
        specifier.type === "ImportSpecifier"
          ? (getName(specifier.imported) ?? name)
          : specifier.type === "ImportDefaultSpecifier"
            ? "default"
            : "*";
      const spec = statement.source.value;
      const source = spec.startsWith(".") ? path.resolve(path.dirname(module.file), spec) : spec;
      return { local: name, imported, source };
    }
  }
  return null;
}

/** Finds a constant that's defined at the top level of a file. */
function findTopLevel(module: SourceModule, name: string) {
  const end = module.code.length;
  return findDeclaration(module, { type: "Identifier", name, start: end, end } as Located);
}

function getRelativeSource(file: string, source: string): string {
  const relative = path.relative(path.dirname(file), source).split(path.sep).join("/");
  return relative.startsWith(".") ? relative : `./${relative}`;
}

/** Returns the name that a file already uses for everything that another file exports. */
function findNamespace(module: SourceModule, source: string, name: string): string {
  for (const statement of module.ast.program.body) {
    if (statement.type === "ImportDeclaration" && statement.source.value === source) {
      const namespace = statement.specifiers.find(
        ({ type }) => type === "ImportNamespaceSpecifier",
      );
      if (namespace !== undefined) {
        return namespace.local.name;
      }
    }
  }
  throw new EditorError(
    `This uses “${name}”, which is imported in a way that can't be added here. Import it in this slide's file first.`,
  );
}
