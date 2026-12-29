import { spawn } from "child_process";

import { compareReleases, MINIMUM_VERSION, readPresenterVersion } from "./versions";

/**
 * The last editor for presentations older than each version of Presenter.js, newest first. Add one
 * whenever `MINIMUM_VERSION` is raised, so that `npx presenter-editor` still opens every
 * presentation. Each points to a minor version, so that it runs that line's newest patch.
 */
const EARLIER_EDITORS: readonly { readonly below: string; readonly editor: string }[] = [
  { below: "0.20", editor: "0.11" },
  { below: "0.13", editor: "0.2" },
];

/** Set for an editor started by another, so that it never hands off again */
const HANDOFF_VARIABLE = "PRESENTER_EDITOR_HANDOFF";

interface EarlierEditor {
  /** The version of Presenter.js that the presentation has */
  readonly presenterVersion: string;
  /** The version of the editor to run, such as "0.2" */
  readonly editor: string;
}

/** Returns the earlier editor to run for a presentation that's too old for this one, if any. */
export function findEarlierEditor(root: string): EarlierEditor | null {
  const presenterVersion = readPresenterVersion(root);
  if (
    process.env[HANDOFF_VARIABLE] !== undefined ||
    presenterVersion === null ||
    compareReleases(presenterVersion, MINIMUM_VERSION) >= 0
  ) {
    return null;
  }
  // The last match has the lowest version, so it's the newest editor that can open it
  const match = EARLIER_EDITORS.filter(
    ({ below }) => compareReleases(presenterVersion, below) < 0,
  ).at(-1);
  return match === undefined ? null : { presenterVersion, editor: match.editor };
}

/** Runs an earlier editor with the same arguments, and returns its exit code. */
export function runEarlierEditor({ presenterVersion, editor }: EarlierEditor, args: string[]) {
  console.log(
    `This presentation uses Presenter.js ${presenterVersion}, so it opens in ` +
      `presenter-editor ${editor}.\n`,
  );
  const child = spawn("npx", ["--yes", `presenter-editor@${editor}`, ...args], {
    env: { ...process.env, [HANDOFF_VARIABLE]: "1" },
    // npx is a script on Windows, which only runs through a shell
    shell: process.platform === "win32",
    stdio: "inherit",
  });
  // Ctrl-C reaches both editors, so this one waits for the other to stop
  const ignoreInterrupt = () => {};
  process.on("SIGINT", ignoreInterrupt);
  return new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => {
      process.off("SIGINT", ignoreInterrupt);
      resolve(code ?? 1);
    });
  });
}
