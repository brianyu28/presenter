#!/usr/bin/env node
import { parseArgs } from "util";

import { getDisplayPath, getElapsedText } from "./format";
import {
  getFramesPerSecond,
  getImageFormat,
  getPositiveNumber,
  getSlideIndices,
  getTime,
  IMAGE_FORMATS,
} from "./parseOptions";
import { runCheck } from "./runCheck";
import { runEdit } from "./runEdit";
import { EXPORT_TYPES, ExportType, runExport } from "./runExport";
import { runRelay } from "./runRelay";
import { ExportStopped } from "./stopping";

/** The exports that each option applies to. Using one with another export is an error. */
const OPTION_TYPES: Record<string, readonly ExportType[]> = {
  author: ["pdf", "notes"],
  format: ["images", "frames", "notes"],
  width: ["images", "frames", "video"],
  fps: ["frames", "video"],
  slides: ["frames", "video"],
  from: ["frames", "video"],
  to: ["frames", "video"],
  hold: ["frames", "video"],
};

const HELP = `Usage: presenter export <type> [options]
       presenter check
       presenter edit [directory] [options]
       presenter relay [options]

Commands:
  export       Export the presentation in this directory
  check        Look for mistakes, like text that doesn't fit, by drawing every build
  edit         Open the visual editor, from the presenter-editor package
  relay        Run a relay for live presentations (see presenter relay --help)

Types:
  pdf          A PDF with a page for each key build
  powerpoint   A PowerPoint file with a slide for each key build
  images       An image of each key build
  frames       An image of every frame, including animations
  video        A video of every frame, with the soundtrack (requires ffmpeg)
  notes        Speaker notes alongside images of each key build

Options:
  -o, --output <path>    File or directory to save to
  --author <name>        Author for PDFs and notes
  --format <format>      Image format: ${IMAGE_FORMATS.join(", ")}
  --width <pixels>       Width of images, frames, and video
  --fps <rate>           Frame rate of frames and video, such as 30 or 29.97
  --slides <list>        Slides for frames and video, such as 3 or 2,5-7
  --from <time>          Time to start frames or video at, such as 83 or 1:23.5
  --to <time>            Time to end frames or video at
  --hold <frames>        Frames to hold after each build, without slide durations
  -h, --help             Show this message

--from and --to are for presentations with slide durations or a soundtrack. A
video's slides must be next to each other. Frames keep their numbers when only
some are exported, so they can replace those from an earlier export.

Ctrl-C while frames are drawn stops and keeps what's done. Again, it quits.

Set FFMPEG_PATH or CHROME_PATH if ffmpeg or Chrome isn't found.
Defaults can be set in presenter.config.ts.`;

async function main(): Promise<void> {
  // Some package managers pass along the `--` that separates their own options
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  // The editor and relay have their own options
  if (args[0] === "edit") {
    process.env.PRESENTER_LIVE ??= "off";
    await runEdit(args.slice(1));
    return;
  }
  if (args[0] === "relay") {
    await runRelay(args.slice(1));
    return;
  }
  // Presentations are drawn without going live
  process.env.PRESENTER_LIVE = "off";

  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      author: { type: "string" },
      format: { type: "string" },
      fps: { type: "string" },
      help: { type: "boolean", short: "h" },
      from: { type: "string" },
      hold: { type: "string" },
      output: { type: "string", short: "o" },
      slides: { type: "string" },
      to: { type: "string" },
      width: { type: "string" },
    },
  });

  const [command, type, ...rest] = positionals;
  if (values.help || command === undefined) {
    console.log(HELP);
    return;
  }
  if (command === "check" && type === undefined && Object.keys(values).length === 0) {
    process.exitCode = (await runCheck(process.cwd())) === 0 ? 0 : 1;
    return;
  }
  if (command !== "export" || !isExportType(type) || rest.length > 0) {
    throw new Error(`Unknown command: ${positionals.join(" ")}\n\n${HELP}`);
  }
  for (const [option, types] of Object.entries(OPTION_TYPES)) {
    if (values[option as keyof typeof values] !== undefined && !types.includes(type)) {
      throw new Error(`--${option} only applies to ${new Intl.ListFormat("en").format(types)}.`);
    }
  }

  const { author, format, fps, from, hold, output, slides, to, width } = values;
  const start = performance.now();
  const filename = await runExport(type, process.cwd(), {
    ...(author !== undefined && { author }),
    ...(format !== undefined && { imageFormat: getImageFormat(format) }),
    ...(fps !== undefined && { framesPerSecond: getFramesPerSecond(fps) }),
    ...(hold !== undefined && { animationHoldFrames: getPositiveNumber("--hold", hold) }),
    ...(output !== undefined && { output }),
    ...(slides !== undefined && { slideIndices: getSlideIndices(slides) }),
    ...(from !== undefined && { startTime: getTime("--from", from) }),
    ...(to !== undefined && { endTime: getTime("--to", to) }),
    ...(width !== undefined && { width: Math.round(getPositiveNumber("--width", width)) }),
  });

  const elapsed = getElapsedText(performance.now() - start);
  console.log(`Exported to ${getDisplayPath(filename)} in ${elapsed}`);
}

function isExportType(type: string | undefined): type is ExportType {
  return EXPORT_TYPES.some((exportType) => exportType === type);
}

main().catch((error) => {
  // Ctrl-C stopped it, and what was saved is reported instead of an error
  if (error instanceof ExportStopped) {
    console.log(error.message);
    process.exitCode = 130;
    return;
  }
  console.error(`\n${error instanceof Error ? error.message : error}`);
  if (error instanceof Error && error.cause instanceof Error) {
    console.error(`Cause: ${error.cause.message}`);
  }
  process.exitCode = 1;
});
