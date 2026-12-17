import { BrowserCanvasObjectRenderer } from "../../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { Presentation } from "../../../types/Presentation";
import { ImageExportSelection } from "../../utils/getImageExportFrames";

export interface ImageRendererProps {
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

  /** The number of images to render at the same time. Higher values are faster but use more memory. */
  readonly concurrency: number;

  readonly getFilenameForImage: (imageIndex: number) => string;
  readonly imageFormat: "png" | "jpeg" | "webp" | "svg";
  /** How frequently to log progress frame. */
  readonly logFrequency: number;
  readonly objectRenderers: Record<string, BrowserCanvasObjectRenderer<any>>;
  /** Image pixels per slide pixel, e.g. 0.5 for images half the presentation's size */
  readonly resolution: number;
  readonly resourcePathPrefix: string;
  /** Which part of the presentation to export, or null for all of it */
  readonly selection: ImageExportSelection | null;
}
