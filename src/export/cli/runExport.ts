import { execFile } from "child_process";
import { mkdir, writeFile } from "fs/promises";
import { homedir } from "os";
import path from "path";
import { promisify } from "util";

import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import { BrowserCanvasObjectRenderer } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { ImageType, UnifiedImage } from "../../renderer/browser-canvas/types/UnifiedImage";
import { ImageRenderer } from "../image-renderer/ImageRenderer";
import { NotesRenderer } from "../notes-renderer/NotesRenderer";
import { PDFRenderer } from "../pdf-renderer/PDFRenderer";
import { PowerPointRenderer } from "../powerpoint-renderer/PowerPointRenderer";
import { ExportConfig } from "../types/ExportConfig";
import { getSkiaCanvas, loadPowerPoint, loadSkiaCanvas } from "../utils/exportPackages";
import { findBrowser } from "./findBrowser";
import { loadProject } from "./loadProject";
import { renderInBrowser } from "./renderInBrowser";
import { createSceneImageRenderer, hasThreeScenes } from "./threeScenes";
import { Project } from "./types";

export const EXPORT_TYPES = ["pdf", "powerpoint", "images", "frames", "notes"] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

/** Settings from the command line, which are used instead of those in the project's config. */
export interface ExportOptions extends Partial<
  Pick<ExportConfig, "animationHoldFrames" | "author" | "framesPerSecond" | "imageFormat">
> {
  /** The exact file or directory to export to */
  readonly output?: string;
}

/** Exports the presentation in a directory, and returns the path that it was saved to. */
export async function runExport(
  type: ExportType,
  root: string,
  options: ExportOptions,
): Promise<string> {
  // Check for missing packages first, since the rest of an export can take a while
  await (type === "powerpoint" ? loadPowerPoint() : loadSkiaCanvas());

  const project = await loadProject(root);
  try {
    return await exportProject(type, project, options);
  } finally {
    await project.server.close();
  }
}

async function exportProject(
  type: ExportType,
  project: Project,
  { output, ...options }: ExportOptions,
): Promise<string> {
  const { presentation, publicDirectory: resourcePathPrefix, root } = project;
  const {
    animationHoldFrames = 1,
    author = null,
    framesPerSecond = 30,
    imageFormat = "png",
    notesSlideWidth = 0.5,
    outputDirectory = "exports",
    powerPointObjectRenderers,
  } = { ...project.config, ...options };

  const name = presentation.title.replace(/[/\\:*?"<>|]/g, "-").trim() || "Presentation";
  const getOutputPath = (filename: string) =>
    path.resolve(root, expandHome(output ?? path.join(outputDirectory, filename)));

  switch (type) {
    case "pdf": {
      const filename = getOutputPath(`${name}.pdf`);
      const objectRenderers = await getObjectRenderers(project);
      await new PDFRenderer({ author, objectRenderers, presentation, resourcePathPrefix }).save(
        filename,
      );
      return filename;
    }

    case "powerpoint": {
      const filename = getOutputPath(`${name}.pptx`);
      await new PowerPointRenderer({
        canvasObjectRenderers: await getObjectRenderers(project),
        objectRenderers: powerPointObjectRenderers ?? {},
        presentation,
        resourcePathPrefix,
      }).save(filename);
      return filename;
    }

    case "images": {
      const directory = getOutputPath(`${name} images`);
      const objectRenderers = await getObjectRenderers(project);
      await new ImageRenderer({
        imageFormat,
        objectRenderers,
        presentation,
        resourcePathPrefix,
      }).save(directory);
      return directory;
    }

    case "frames": {
      const directory = getOutputPath(`${name} frames`);
      const frameProps = { animationHoldFrames, framesPerSecond };
      const browserPath = getBrowserForScenes(project);
      if (browserPath === null) {
        await new ImageRenderer({
          ...frameProps,
          imageFormat,
          isAnimatedExport: true,
          logFrequency: 100,
          objectRenderers: await getObjectRenderers(project),
          presentation,
          resourcePathPrefix,
        }).save(directory);
        return directory;
      }

      // Saving an image of each scene in every frame would use too much memory, so render the
      // entire frame in the browser instead
      if (imageFormat === "svg") {
        throw new Error("Frames with 3D scenes can't be exported as SVGs.");
      }
      await mkdir(directory, { recursive: true });
      await renderInBrowser(project, {
        browserPath,
        task: { ...frameProps, type: "frames", imageFormat },
        onImage: (filename, image) =>
          writeFile(path.join(directory, path.basename(filename)), image),
      });
      return directory;
    }

    case "notes": {
      const directory = getOutputPath(`${name} notes`);
      const notesFilename = `${name}.typ`;
      await new NotesRenderer({
        author,
        imageFormat,
        notesFilename,
        objectRenderers: await getObjectRenderers(project),
        presentation,
        resourcePathPrefix,
        slideWidth: notesSlideWidth,
      }).save(directory);
      return compileNotes(path.join(directory, notesFilename));
    }
  }
}

/** Returns renderers for custom objects and 3D scenes, which first need to be drawn in a browser. */
async function getObjectRenderers(
  project: Project,
): Promise<Record<string, BrowserCanvasObjectRenderer<any>>> {
  const imageBySceneKey: Record<string, UnifiedImage> = {};
  const browserPath = getBrowserForScenes(project);

  if (browserPath !== null) {
    const { loadImage } = getSkiaCanvas();
    await renderInBrowser(project, {
      browserPath,
      task: { type: "scenes" },
      onImage: async (sceneKey, data) => {
        const image = (await loadImage(data)) as unknown as HTMLImageElement;
        imageBySceneKey[sceneKey] = { type: ImageType.Node, image };
      },
    });
  }

  return {
    [ThreeObjectType.SCENE]: createSceneImageRenderer(project.presentation, imageBySceneKey),
    ...project.config.objectRenderers,
  };
}

/** Returns the path to a browser if one is needed for 3D scenes, or null to export without one. */
function getBrowserForScenes({ config, presentation }: Project): string | null {
  const hasSceneRenderer = config.objectRenderers?.[ThreeObjectType.SCENE] !== undefined;
  if (hasSceneRenderer || !hasThreeScenes(presentation)) {
    return null;
  }

  const browserPath = findBrowser();
  if (browserPath === null) {
    console.warn(
      "Exporting 3D scenes requires Chrome, so any fallback images will be used instead. " +
        "If Chrome is installed, set CHROME_PATH to its location.",
    );
  }
  return browserPath;
}

/** Converts notes to a PDF if Typst is installed, and returns the path to the finished notes. */
async function compileNotes(filename: string): Promise<string> {
  try {
    await promisify(execFile)("typst", ["compile", filename]);
    return filename.replace(/\.typ$/, ".pdf");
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
