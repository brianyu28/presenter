#!/usr/bin/env node
import { realpathSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parseArgs } from "util";

import { findEarlierEditor, runEarlierEditor } from "./server/earlierEditors";
import { startEditor } from "./server/startEditor";
import { EDITOR_PATH } from "./shared/protocol";

const DEFAULT_PORT = 8090;

const HELP = `Usage: presenter edit [directory] [options]

Opens an editor for the presentation in a directory, which is the current one by default.

Options:
  -p, --port <number>    Port to use (default: ${DEFAULT_PORT})
  --no-open              Don't open the editor in a browser
  -h, --help             Show this message`;

/**
 * Opens the editor with command-line arguments, which `presenter edit` passes along, since the
 * editor is a package of its own.
 */
export async function runEditor(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    // Some package managers pass along the `--` that separates their own options
    args: args.filter((arg) => arg !== "--"),
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      "no-open": { type: "boolean" },
      port: { type: "string", short: "p", default: String(DEFAULT_PORT) },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }

  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("--port must be a number from 1 to 65535.");
  }

  const root = path.resolve(positionals[0] ?? ".");
  const earlierEditor = findEarlierEditor(root);
  if (earlierEditor !== null) {
    process.exitCode = await runEarlierEditor(earlierEditor, args);
    return;
  }
  const server = await startEditor(root, { port, open: !values["no-open"] });
  const address = server.resolvedUrls?.local[0] ?? `http://localhost:${port}/`;
  console.log(`\nEditing ${root}\n\n  ${new URL(EDITOR_PATH, address)}\n`);
}

/** Whether this file is being run, rather than imported by `presenter edit`. */
function isRun(): boolean {
  const script = process.argv[1];
  try {
    return (
      script !== undefined && realpathSync(script) === realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isRun()) {
  runEditor(process.argv.slice(2)).catch((error) => {
    console.error(`\n${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  });
}
