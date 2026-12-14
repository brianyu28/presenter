#!/usr/bin/env node
import path from "path";
import { parseArgs } from "util";

import { ExportConfig } from "../types/ExportConfig";
import { runEdit } from "./runEdit";
import { EXPORT_TYPES, ExportType, runExport } from "./runExport";

const IMAGE_FORMATS = ["png", "jpeg", "webp", "svg"] as const;

const HELP = `Usage: presenter export <type> [options]
       presenter edit [directory] [options]

Commands:
  export       Export the presentation in this directory
  edit         Open the visual editor, from the presenter-editor package

Types:
  pdf          A PDF with a page for each key build
  powerpoint   A PowerPoint file with a slide for each key build
  images       An image of each key build
  frames       An image of every frame, including animations
  notes        Speaker notes alongside images of each key build

Options:
  -o, --output <path>    File or directory to save to
  --author <name>        Author for PDFs and notes
  --format <format>      Image format: ${IMAGE_FORMATS.join(", ")}
  --fps <number>         Frames per second, when exporting frames
  --hold <number>        Frames to hold after each animation, when exporting frames
  -h, --help             Show this message

Defaults can be set in presenter.config.ts.`;

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  // The editor has its own options
  if (args[0] === "edit") {
    await runEdit(args.slice(1));
    return;
  }

  const { positionals, values } = parseArgs({
    // Some package managers pass along the `--` that separates their own options
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    allowPositionals: true,
    options: {
      author: { type: "string" },
      format: { type: "string" },
      fps: { type: "string" },
      help: { type: "boolean", short: "h" },
      hold: { type: "string" },
      output: { type: "string", short: "o" },
    },
  });

  const [command, type, ...rest] = positionals;
  if (values.help || command === undefined) {
    console.log(HELP);
    return;
  }
  if (command !== "export" || !isExportType(type) || rest.length > 0) {
    throw new Error(`Unknown command: ${positionals.join(" ")}\n\n${HELP}`);
  }

  const { author, format, fps, hold, output } = values;
  const start = performance.now();
  const filename = await runExport(type, process.cwd(), {
    ...(author !== undefined && { author }),
    ...(format !== undefined && { imageFormat: getImageFormat(format) }),
    ...(fps !== undefined && { framesPerSecond: getPositiveNumber("--fps", fps) }),
    ...(hold !== undefined && { animationHoldFrames: getPositiveNumber("--hold", hold) }),
    ...(output !== undefined && { output }),
  });

  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  const relativePath = path.relative(process.cwd(), filename);
  const displayPath = relativePath.startsWith("..") ? filename : relativePath;
  console.log(`Exported to ${displayPath} in ${seconds} seconds`);
}

function isExportType(type: string | undefined): type is ExportType {
  return EXPORT_TYPES.some((exportType) => exportType === type);
}

function getImageFormat(format: string): NonNullable<ExportConfig["imageFormat"]> {
  const imageFormat = IMAGE_FORMATS.find((name) => name === format.replace(/^jpg$/, "jpeg"));
  if (imageFormat === undefined) {
    throw new Error(`--format must be one of ${IMAGE_FORMATS.join(", ")}.`);
  }
  return imageFormat;
}

function getPositiveNumber(option: string, value: string): number {
  const number = Number(value);
  if (!(number > 0 && number < Infinity)) {
    throw new Error(`${option} must be a positive number.`);
  }
  return number;
}

main().catch((error) => {
  console.error(`\n${error instanceof Error ? error.message : error}`);
  if (error instanceof Error && error.cause instanceof Error) {
    console.error(`Cause: ${error.cause.message}`);
  }
  process.exitCode = 1;
});
