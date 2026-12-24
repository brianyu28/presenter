import type { InlineConfig, ViteDevServer } from "vite" with { "resolution-mode": "import" };

import { Presentation } from "../../types/Presentation";
import { ExportConfig } from "../types/ExportConfig";
import { ImageExportSelection } from "../utils/getImageExportFrames";

/** The project's own copy of Vite, which is loaded when an export starts. */
export type Vite = typeof import("vite", { with: { "resolution-mode": "import" } });
export type ViteConfig = InlineConfig;

export interface Project {
  readonly root: string;
  readonly config: ExportConfig;
  /** Path from the root to the project's config file, or null if it doesn't have one */
  readonly configPath: string | null;
  readonly presentation: Presentation;
  /** Directory for images that are referenced by path */
  readonly publicDirectory: string;
  readonly vite: Vite;
  readonly viteConfig: ViteConfig;
  readonly server: ViteDevServer;
}

/** Something to render in a browser, for anything that Node.js can't render. */
export type BrowserTask =
  | { readonly type: "scenes"; readonly resolution: number }
  | {
      readonly type: "frames";
      readonly animationHoldFrames: number;
      readonly framesPerSecond: number;
      readonly imageFormat: "png" | "jpeg" | "webp";
      readonly resolution: number;
      readonly selection: ImageExportSelection | null;
    };
