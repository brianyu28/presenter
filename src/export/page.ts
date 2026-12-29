import { ThreeObjectType } from "../3d/objects/ThreeObjectType";
import { ThreeScene } from "../3d/objects/ThreeScene";
import { getRenderedThreeSceneCanvas } from "../3d/renderers/threeSceneRenderer";
import { BrowserCanvasObjectRenderer } from "../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { DEFAULT_OBJECT_RENDERERS } from "../renderer/browser-canvas/utils/defaultObjectRenderers";
import { Presentation } from "../types/Presentation";
import { Slide } from "../types/Slide";
import { getObjectsBySlide } from "../utils/presentation/getPresentationObjects";
import { BrowserImageRenderer } from "./browser-image-renderer/BrowserImageRenderer";
import { getSceneKey, isThreeScene } from "./cli/threeScenes";
import type { BrowserTask } from "./cli/types";
import { ExportConfig } from "./types/ExportConfig";

interface Args {
  readonly config: ExportConfig;
  readonly loadPresentation: () => Promise<Presentation>;
  readonly pagePath: string;
  readonly task: BrowserTask;
}

/**
 * How many images to send between garbage collections. An image's data is kept outside of
 * JavaScript until its Blob is collected, which barely happens on its own since the page uses so
 * little memory, so a long export at a large size would otherwise fill the browser's storage for
 * them, and sending the next one fails.
 */
const IMAGES_PER_COLLECTION = 20;

/** Renders images for the `presenter export` command, which opens this page in a browser. */
export async function renderPage({
  config,
  loadPresentation,
  pagePath,
  task,
}: Args): Promise<void> {
  let sentCount = 0;
  const send = async (
    type: string,
    body: BodyInit | null = null,
    name: string = "",
    source: string = "",
  ) => {
    const url = `${pagePath}/${type}?name=${encodeURIComponent(name)}&source=${encodeURIComponent(source)}`;
    const response = await fetch(url, { method: "POST", body });
    if (!response.ok) {
      throw new Error("Could not save an image.");
    }
    if (body instanceof Blob && ++sentCount % IMAGES_PER_COLLECTION === 0) {
      // Only there when the browser was started with --expose-gc
      (globalThis as { gc?: () => void }).gc?.();
    }
  };

  // Passes along warnings and errors in the browser, which would otherwise never be seen
  for (const [level, label] of [
    ["error", "Error"],
    ["warn", "Warning"],
  ] as const) {
    const log = console[level];
    console[level] = (...args: unknown[]) => {
      log(...args);
      const body = `${label} in the browser: ${args.map(formatLogPart).join(" ")}`;
      void fetch(`${pagePath}/log`, { method: "POST", body }).catch(() => {});
    };
  }

  try {
    const presentation = await loadPresentation();
    await send("loaded");
    const objectRenderers = { ...DEFAULT_OBJECT_RENDERERS, ...config.objectRenderers };

    if (task.type === "scenes") {
      await renderScenes(presentation, objectRenderers, task.resolution, (name, image) =>
        send("image", image, name),
      );
    } else {
      await new BrowserImageRenderer({
        ...task,
        presentation,
        objectRenderers,
        isAnimatedExport: true,
        // Frames are named by their numbers. One that looks the same as the last one is sent as a
        // copy of it.
        onRenderImage: ({ blob, imageIndex, repeatOf }) =>
          repeatOf === null
            ? send("image", blob, String(imageIndex))
            : send("repeat", null, String(imageIndex), String(repeatOf)),
      }).render();
    }
    await send("finished");
  } catch (error) {
    await send("failed", error instanceof Error ? error.message : String(error));
  }
}

function formatLogPart(part: unknown): string {
  if (part instanceof Error) {
    return part.message;
  }
  if (typeof part === "object" && part !== null) {
    try {
      return JSON.stringify(part);
    } catch {
      return String(part);
    }
  }
  return String(part);
}

/** Renders an image of each 3D scene, in each build that's included in exports. */
async function renderScenes(
  presentation: Presentation,
  objectRenderers: Record<string, BrowserCanvasObjectRenderer<any>>,
  resolution: number,
  onRenderScene: (sceneKey: string, image: Blob) => Promise<void>,
): Promise<void> {
  const renderScene = objectRenderers[ThreeObjectType.SCENE];
  const canvasBySceneKey = new Map<string, HTMLCanvasElement>();

  const renderAndCaptureScene: BrowserCanvasObjectRenderer<any> = (args) => {
    renderScene?.(args);
    const canvas = getRenderedThreeSceneCanvas(args.originalObject as ThreeScene, resolution);
    if (canvas !== null) {
      canvasBySceneKey.set(getSceneKey(drawnPresentation, args), canvas);
    }
  };

  // Leave out slides without any scenes, but keep the position of every other slide
  const emptySlide = Slide({ isEndKey: false });
  const objectsBySlide = getObjectsBySlide(presentation);
  const drawnPresentation = {
    ...presentation,
    slides: presentation.slides.map((slide, index) =>
      objectsBySlide[index]!.some(isThreeScene) ? slide : emptySlide,
    ),
  };

  await new BrowserImageRenderer({
    presentation: drawnPresentation,
    objectRenderers: { ...objectRenderers, [ThreeObjectType.SCENE]: renderAndCaptureScene },
    resolution,
    onRenderImage: async () => {
      for (const [sceneKey, canvas] of canvasBySceneKey) {
        const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
        if (image === null) {
          throw new Error("Could not save an image of a 3D scene.");
        }
        await onRenderScene(sceneKey, image);
      }
      canvasBySceneKey.clear();
    },
  }).render();
}
