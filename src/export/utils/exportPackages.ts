import { createRequire } from "module";
import type PptxGenJS from "pptxgenjs";

import { matchBrowserFontMetrics } from "./matchBrowserFontMetrics";

type SkiaCanvas = typeof import("skia-canvas");

// Export packages are loaded when an export starts, since they're only installed in projects that
// need them
let skiaCanvas: SkiaCanvas | null = null;

/** Loads `skia-canvas`, which must happen before creating a canvas. */
export async function loadSkiaCanvas(): Promise<void> {
  if (skiaCanvas === null) {
    [skiaCanvas] = await importPackages([import("skia-canvas")]);
    matchBrowserFontMetrics(skiaCanvas);
  }
}

/** Loads the packages for PowerPoint exports, and returns an empty PowerPoint presentation. */
export async function loadPowerPoint(): Promise<PptxGenJS> {
  const [loadedSkiaCanvas, PowerPoint] = await importPackages([
    import("skia-canvas"),
    // Its CommonJS build is loaded, since older versions of Node.js can't import its other one
    (async () => createRequire(import.meta.url)("pptxgenjs") as typeof PptxGenJS)(),
  ]);
  skiaCanvas = loadedSkiaCanvas;
  matchBrowserFontMetrics(skiaCanvas);
  return new PowerPoint();
}

export function getSkiaCanvas(): SkiaCanvas {
  if (skiaCanvas === null) {
    throw new Error("skia-canvas hasn't been loaded yet.");
  }
  return skiaCanvas;
}

/** Waits for packages to load, or throws an error with instructions for installing missing ones. */
async function importPackages<T extends unknown[]>(
  imports: readonly [...{ [K in keyof T]: Promise<T[K]> }],
): Promise<T> {
  const missingPackages = (await Promise.allSettled(imports)).flatMap((result) =>
    result.status === "rejected" ? (getMissingPackage(result.reason) ?? []) : [],
  );
  if (missingPackages.length > 0) {
    throw new Error(
      `To use this export, install ${missingPackages.join(" and ")}:\n\n` +
        `  ${getInstallCommand()} ${missingPackages.join(" ")}\n`,
    );
  }
  return (await Promise.all(imports)) as T;
}

function getMissingPackage(error: unknown): string | undefined {
  return /^Cannot find (?:package|module) '(pptxgenjs|skia-canvas)'/.exec(
    error instanceof Error ? error.message : "",
  )?.[1];
}

/** Returns the command for the package manager that's running the current script, if there is one. */
function getInstallCommand(): string {
  const userAgent = process.env["npm_config_user_agent"] ?? "";
  const packageManager = /^(bun|pnpm|yarn)\//.exec(userAgent)?.[1];
  return packageManager === undefined ? "npm install" : `${packageManager} add`;
}
