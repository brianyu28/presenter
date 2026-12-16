import { existsSync, readFileSync } from "fs";
import path from "path";

/** The editor's own version, filled in by the build */
declare const __EDITOR_VERSION__: string;

export const EDITOR_VERSION = __EDITOR_VERSION__;

/** Returns the version of Presenter.js that a presentation has installed, if it has one. */
export function readPresenterVersion(root: string): string | null {
  const packagePath = path.join(root, "node_modules/presenter/package.json");
  if (!existsSync(packagePath)) {
    return null;
  }
  const { version } = JSON.parse(readFileSync(packagePath, "utf8")) as { version: string };
  return version;
}
