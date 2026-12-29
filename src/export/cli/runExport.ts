import { execFile } from "child_process";
import { statSync } from "fs";
import { homedir } from "os";
import path from "path";
import { promisify } from "util";

import { ObjectType } from "../../types/ObjectType";
import { getPresentationObjects } from "../../utils/presentation/getPresentationObjects";
import { warnAboutPresentation } from "../../utils/presentation/warnAboutPresentation";
import { isTimedPresentation } from "../../utils/timeline/slideTiming";
import { ImageRenderer } from "../image-renderer/ImageRenderer";
import { NotesRenderer } from "../notes-renderer/NotesRenderer";
import { PDFRenderer } from "../pdf-renderer/PDFRenderer";
import { PowerPointRenderer } from "../powerpoint-renderer/PowerPointRenderer";
import { ExportConfig } from "../types/ExportConfig";
import { loadPowerPoint, loadSkiaCanvas } from "../utils/exportPackages";
import { snapFrameRate } from "./encodeVideo";
import { exportFrames } from "./exportFrames";
import { exportVideo } from "./exportVideo";
import { withExtension } from "./format";
import { loadProject } from "./loadProject";
import { getBrowserForScenes, getObjectRenderers } from "./objectRenderers";
import { runStoppably } from "./stopping";
import { Project } from "./types";

export const EXPORT_TYPES = ["pdf", "powerpoint", "images", "frames", "video", "notes"] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

/** Settings from the command line, which are used instead of those in the project's config. */
export interface ExportOptions extends Partial<
  Pick<ExportConfig, "animationHoldFrames" | "author" | "framesPerSecond" | "imageFormat" | "width">
> {
  /** The exact file or directory to export to */
  readonly output?: string;
  /** Slides to export frames or video of, by index, starting at 0 */
  readonly slideIndices?: readonly number[];
  /** Times in a video to export frames or video between, in milliseconds */
  readonly startTime?: number;
  readonly endTime?: number;
}

/**
 * Exports the presentation in a directory, and returns the path that it was saved to. Ctrl-C stops
 * it, and closes any programs it started.
 */
export async function runExport(
  type: ExportType,
  root: string,
  options: ExportOptions,
): Promise<string> {
  // Check for missing packages first, since the rest of an export can take a while. Frames and
  // videos with 3D scenes are drawn in a browser, so they're checked once the project has loaded.
  if (type === "powerpoint") {
    await loadPowerPoint();
  } else if (type !== "frames" && type !== "video") {
    await loadSkiaCanvas();
  }

  return runStoppably(async () => {
    const project = await loadProject(root);
    try {
      return await exportProject(type, project, options);
    } finally {
      await project.server.close();
    }
  });
}

/**
 * How many pixels wide a slide's image would be if it were as wide as a page of notes, which is
 * over 500 for each inch.
 */
const NOTES_PAGE_PIXELS = 3840;

async function exportProject(
  type: ExportType,
  project: Project,
  { output, slideIndices, startTime, endTime, ...options }: ExportOptions,
): Promise<string> {
  const { presentation, publicDirectory: resourcePathPrefix, root } = project;
  const config = { ...project.config, ...options };
  const {
    author = null,
    imageFormat = "png",
    links = true,
    notesSlideWidth = 0.5,
    outputDirectory = "exports",
    powerPointObjectRenderers,
    width,
  } = config;

  const name = presentation.title.replace(/[/\\:*?"<>|]/g, "-").trim() || "Presentation";
  const getOutputPath = (suffix: string, extension: string = "") => {
    const filename = `${name}${suffix}${extension}`;
    if (output === undefined) {
      return path.resolve(root, expandHome(outputDirectory), filename);
    }
    const target = path.resolve(root, expandHome(output));
    const isFolder =
      /[/\\]$/.test(output) || statSync(target, { throwIfNoEntry: false })?.isDirectory();
    if (extension !== "" && isFolder) {
      return path.join(target, filename);
    }
    return withExtension(target, extension);
  };
  const resolution = width === undefined ? 1 : width / presentation.size.width;

  // Warnings are shown before anything else, since a progress line would be drawn over them
  warnAboutPresentation(presentation);
  const browserPath = getBrowserForScenes(project);

  switch (type) {
    case "pdf": {
      const filename = getOutputPath("", ".pdf");
      await new PDFRenderer({
        author,
        links,
        objectRenderers: await getObjectRenderers(project, browserPath),
        presentation,
        resourcePathPrefix,
      }).save(filename);
      return filename;
    }

    case "powerpoint": {
      const filename = getOutputPath("", ".pptx");
      await new PowerPointRenderer({
        canvasObjectRenderers: await getObjectRenderers(project, browserPath),
        links,
        objectRenderers: powerPointObjectRenderers ?? {},
        presentation,
        resourcePathPrefix,
      }).save(filename);
      return filename;
    }

    case "images": {
      const directory = getOutputPath(" images");
      await new ImageRenderer({
        imageFormat,
        objectRenderers: await getObjectRenderers(project, browserPath, resolution),
        presentation,
        resolution,
        resourcePathPrefix,
      }).save(directory);
      return directory;
    }

    case "frames":
    case "video": {
      const { animationHoldFrames } = config;
      if (animationHoldFrames !== undefined && isTimedPresentation(presentation)) {
        console.warn(
          `${options.animationHoldFrames === undefined ? "animationHoldFrames" : "--hold"} ` +
            "doesn't apply to presentations with a soundtrack or slide durations, whose slides " +
            "last as long as they say.",
        );
      }
      if (
        getPresentationObjects(presentation).some(
          ({ objectType }) => objectType === ObjectType.VIDEO,
        )
      ) {
        console.warn("Exports can't play a `Video` yet, so there's a still picture of each one.");
      }
      if (browserPath === null) {
        await loadSkiaCanvas();
      }
      const frameOptions = {
        animationHoldFrames: animationHoldFrames ?? 1,
        framesPerSecond: snapFrameRate(config.framesPerSecond ?? 30),
        resolution,
        selection:
          slideIndices === undefined && startTime === undefined && endTime === undefined
            ? null
            : {
                slideIndices: slideIndices ?? null,
                startTime: startTime ?? null,
                endTime: endTime ?? null,
              },
      };

      if (type === "frames") {
        const directory = getOutputPath(" frames");
        await exportFrames(project, browserPath, directory, { ...frameOptions, imageFormat });
        return directory;
      }
      const filename = getOutputPath("", ".mp4");
      await exportVideo(project, browserPath, filename, frameOptions);
      return filename;
    }

    case "notes": {
      // Notes are a directory, so one named like a PDF is where the finished notes go instead
      const target = getOutputPath(" notes");
      const pdfFilename =
        /\.pdf$/i.test(output ?? "") && !statSync(target, { throwIfNoEntry: false })?.isDirectory()
          ? target
          : null;
      const directory = pdfFilename === null ? target : target.slice(0, -".pdf".length);
      const notesFilename = `${name}.typ`;
      // Slides are small on the page, so larger images would only take longer to make into a PDF
      const notesResolution =
        width === undefined
          ? Math.min(1, (notesSlideWidth * NOTES_PAGE_PIXELS) / presentation.size.width)
          : resolution;
      await new NotesRenderer({
        author,
        imageFormat,
        notesFilename,
        objectRenderers: await getObjectRenderers(project, browserPath, notesResolution),
        presentation,
        resolution: notesResolution,
        resourcePathPrefix,
        slideWidth: notesSlideWidth,
      }).save(directory);
      return compileNotes(path.join(directory, notesFilename), pdfFilename);
    }
  }
}

/**
 * Converts notes to a PDF if Typst is installed, and returns the path to the finished notes. The
 * PDF is saved beside the notes unless it's given a path of its own.
 */
async function compileNotes(filename: string, pdfFilename: string | null): Promise<string> {
  const output = pdfFilename ?? filename.replace(/\.typ$/, ".pdf");
  try {
    await promisify(execFile)("typst", ["compile", filename, output]);
    return output;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    console.warn("To convert notes to a PDF, install Typst: https://typst.app/open-source");
    return filename;
  }
}

/** A shell only expands `~` in some arguments, and never in a config file. */
function expandHome(filename: string): string {
  return filename.replace(/^~(?=$|[/\\])/, homedir());
}
