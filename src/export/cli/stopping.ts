import { ChildProcess, spawn, SpawnOptions } from "child_process";
import { rmSync } from "fs";

/** What's thrown when an export is stopped partway, with a message about what was kept. */
export class ExportStopped extends Error {}

/**
 * How long after Ctrl-C another one counts as pressing it again, in milliseconds. Before that, it's
 * the same press passed along: the terminal sends it to every program in the group, and a package
 * runner like npx also passes on the one it gets.
 */
const REPEAT_DELAY = 500;

/** Whether Ctrl-C has been pressed to stop part of an export that can be stopped partway */
let isRequested = false;
let requestTime = 0;
/** What to call when Ctrl-C is pressed during part of an export that can be stopped partway */
let onStopPartway: (() => void) | null = null;
const listeners = new Set<() => void>();
const helpers = new Set<ChildProcess>();
const temporaryPaths = new Set<string>();

/**
 * Runs an export so that Ctrl-C closes the programs it started, like a browser or ffmpeg, and
 * removes its temporary files. While frames are drawn, which `stopPartway` marks, the first Ctrl-C
 * finishes what's in progress and keeps what's done. Otherwise, and the second time, it quits.
 */
export async function runStoppably<T>(run: () => Promise<T>): Promise<T> {
  isRequested = false;
  const onSignal = () => {
    if (isRequested && performance.now() - requestTime < REPEAT_DELAY) {
      return;
    }
    if (isRequested || onStopPartway === null) {
      quit();
    }
    isRequested = true;
    requestTime = performance.now();
    onStopPartway();
    for (const listener of listeners) {
      listener();
    }
  };
  // Closing the terminal, or a request to stop from another program, quits straight away
  const onHangUp = () => quit(129);
  const onTerminate = () => quit(143);
  process.on("SIGINT", onSignal);
  process.on("SIGHUP", onHangUp);
  process.on("SIGTERM", onTerminate);
  // Node.js can also quit after an error that isn't caught, like when output can't be written
  process.on("exit", cleanUp);
  try {
    return await run();
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGHUP", onHangUp);
    process.off("SIGTERM", onTerminate);
    process.off("exit", cleanUp);
  }
}

/**
 * Runs part of an export that the first Ctrl-C can stop partway, like drawing frames. Once it's
 * pressed, this calls `onStop`, and then throws an ExportStopped error once `run` has finished what
 * it's in the middle of, so that what's saved can be reported.
 */
export async function stopPartway<T>(onStop: () => void, run: () => Promise<T>): Promise<T> {
  onStopPartway = onStop;
  try {
    return await run();
  } catch (error) {
    // Whatever stopped it, like the browser closing, it was stopped on purpose
    throw isRequested ? new ExportStopped() : error;
  } finally {
    onStopPartway = null;
  }
}

/** Throws if the export has been stopped, so that nothing more is done. */
export function throwIfStopped(): void {
  if (isRequested) {
    throw new ExportStopped();
  }
}

/** Returns a promise that rejects once the export is stopped, to stop waiting for something. */
export function whenStopped(): { promise: Promise<never>; dispose: () => void } {
  let listener = () => {};
  const promise = new Promise<never>((_resolve, reject) => {
    listener = () => reject(new ExportStopped());
    if (isRequested) {
      listener();
    }
  });
  promise.catch(() => {});
  listeners.add(listener);
  return { promise, dispose: () => listeners.delete(listener) };
}

/**
 * Starts a program that the export uses, like a browser or ffmpeg. It's detached from the terminal,
 * which would otherwise send Ctrl-C to it too, so that the export can finish with it first. On
 * Windows, that also keeps it from opening a console window.
 */
export function spawnHelper(command: string, args: string[], options: SpawnOptions): ChildProcess {
  const child = spawn(command, args, { ...options, detached: true, windowsHide: true });
  helpers.add(child);
  child.once("exit", () => helpers.delete(child));
  return child;
}

/** Removes a file or directory if the export quits before it's done with it. */
export function removeOnQuit(path: string): () => void {
  temporaryPaths.add(path);
  return () => temporaryPaths.delete(path);
}

/** Quits straight away, which cleans up as Node.js exits, with the code for the signal that quit. */
function quit(exitCode: number = 130): never {
  process.stderr.write("\n");
  process.exit(exitCode);
}

/** Closes helpers, along with any programs they started, and removes temporary files. */
function cleanUp(): void {
  for (const helper of helpers) {
    if (helper.pid === undefined || helper.exitCode !== null) {
      continue;
    }
    try {
      // A detached helper leads a process group, which includes the programs it started, except
      // on Windows, where a browser closes its own processes.
      if (process.platform === "win32") {
        helper.kill("SIGKILL");
      } else {
        process.kill(-helper.pid, "SIGKILL");
      }
    } catch {
      // It has already exited
    }
  }
  for (const path of temporaryPaths) {
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // A helper may still have it open, so it's left for the system to clean up
    }
  }
}
