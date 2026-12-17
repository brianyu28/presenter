import { BrowserCanvasObjectRenderer } from "../../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { Presentation } from "../../../types/Presentation";
import { SlideObject } from "../../../types/SlideObject";
import { ImageExportFrame, ImageExportSelection } from "../../utils/getImageExportFrames";

export type BrowserImageFormat = "png" | "jpeg" | "webp";

export interface BrowserImageRendererImage extends ImageExportFrame {
  readonly blob: Blob;
  readonly filename: string;
}

export interface BrowserImageRendererProps {
  readonly presentation: Presentation;

  /**
   * An animated export includes all frames of animation in the entire presentation.
   * Non-animated exports only include key builds.
   */
  readonly isAnimatedExport: boolean;

  /**
   * The number of frames to hold for each animation step.
   * Applies only to animated exports.
   */
  readonly animationHoldFrames: number;

  /**
   * The number of frames per second for animated exports.
   */
  readonly framesPerSecond: number;

  readonly getFilenameForImage: (imageIndex: number) => string;
  readonly imageFormat: BrowserImageFormat;
  readonly imageQuality: number | undefined;
  /** How frequently to log progress frame. */
  readonly logFrequency: number;
  readonly objectRenderers: Record<string, BrowserCanvasObjectRenderer<SlideObject>>;
  readonly onRenderImage: (image: BrowserImageRendererImage) => void | Promise<void>;
  readonly renderScale: number;
  /** Image pixels per slide pixel, e.g. 0.5 for images half the presentation's size */
  readonly resolution: number;
  readonly resourcePathPrefix: string;
  /** Which part of the presentation to export, or null for all of it */
  readonly selection: ImageExportSelection | null;
  readonly waitForFonts: boolean;
}
