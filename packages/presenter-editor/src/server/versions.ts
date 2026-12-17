import { existsSync, readFileSync } from "fs";
import path from "path";

/** The editor's own version, filled in by the build */
declare const __EDITOR_VERSION__: string;

export const EDITOR_VERSION = __EDITOR_VERSION__;

/**
 * The first version of Presenter.js that tells the editor enough about what it's drawing. When
 * raising it, add the editor that older presentations should use to `EARLIER_EDITORS`.
 */
export const MINIMUM_VERSION = "0.13";

/** Returns the version of Presenter.js that a presentation has installed, if it has one. */
export function readPresenterVersion(root: string): string | null {
  const packagePath = path.join(root, "node_modules/presenter/package.json");
  if (!existsSync(packagePath)) {
    return null;
  }
  const { version } = JSON.parse(readFileSync(packagePath, "utf8")) as { version: string };
  return version;
}

/**
 * Compares two versions by their major and minor numbers. Changes in a patch release don't
 * affect the editor.
 */
export function compareReleases(a: string, b: string): number {
  const [aMajor = 0, aMinor = 0] = a.split(".").map(Number);
  const [bMajor = 0, bMinor = 0] = b.split(".").map(Number);
  return aMajor - bMajor || aMinor - bMinor;
}
