#!/usr/bin/env node
import path from "path";
import { parseArgs } from "util";

import { startEditor } from "./server/startEditor";
import { EDITOR_PATH } from "./shared/protocol";

const DEFAULT_PORT = 8090;

const HELP = `Usage: presenter-editor [directory] [options]

Opens an editor for the presentation in a directory, which is the current one by default.

Options:
  -p, --port <number>    Port to use (default: ${DEFAULT_PORT})
  --no-open              Don't open the editor in a browser
  -h, --help             Show this message`;

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    // Some package managers pass along the `--` that separates their own options
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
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
  const server = await startEditor(root, { port, open: !values["no-open"] });
  const address = server.resolvedUrls?.local[0] ?? `http://localhost:${port}/`;
  console.log(`\nEditing ${root}\n\n  ${new URL(EDITOR_PATH, address)}\n`);
}

main().catch((error) => {
  console.error(`\n${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
