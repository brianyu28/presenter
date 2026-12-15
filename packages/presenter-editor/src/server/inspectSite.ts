import path from "path";

import { SiteId, SiteInfo } from "../shared/protocol";
import { Located, Node, withoutTypes } from "./ast";
import { getParent } from "./scopes";
import { SourceFiles } from "./SourceFiles";
import { SourceModule, SourceModules } from "./SourceModules";

/** Describes a call, and where it is. */
export function inspectSite(
  modules: SourceModules,
  files: SourceFiles,
  site: SiteId,
): SiteInfo | null {
  const found = modules.getCall(site);
  if (found === null) {
    return null;
  }

  const { call, module } = found;
  const callee = call.callee as Located;
  return {
    id: site,
    start: call.start,
    end: call.end,
    file: module.file,
    displayPath: path.relative(files.root, module.file),
    line: call.loc?.start.line ?? 1,
    column: (call.loc?.start.column ?? 0) + 1,
    callee: module.code.slice(callee.start, callee.end),
    library: files.getLibraryName(module.file),
    variable: getVariableName(module, call),
  };
}

/** Returns the name of the `const` that a call's result is kept in, if it's the whole value. */
function getVariableName(module: SourceModule, call: Located): string | null {
  let node: Node = call;
  let parent = getParent(module, node);
  // Type assertions don't change what's kept, like `Group([…]) as Group`
  while (parent !== null && withoutTypes(parent as Located) !== parent) {
    node = parent;
    parent = getParent(module, node);
  }
  const declaration = parent && getParent(module, parent);
  return parent?.type === "VariableDeclarator" &&
    parent.init === node &&
    parent.id.type === "Identifier" &&
    declaration?.type === "VariableDeclaration" &&
    declaration.kind === "const"
    ? parent.id.name
    : null;
}
