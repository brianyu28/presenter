import path from "path";

import { SiteId, SiteInfo } from "../shared/protocol";
import { Located } from "./ast";
import { SourceFiles } from "./SourceFiles";
import { SourceModules } from "./SourceModules";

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
  };
}
