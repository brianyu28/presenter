import { BrowserCanvasObjectRenderer } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { Presentation } from "../../types/Presentation";
import { PowerPointObjectRenderer } from "../powerpoint-renderer/types/PowerPointObjectRenderer";

/** Settings for the `presenter export` command, exported from a `presenter.config.ts` file. */
export interface ExportConfig {
  /** The presentation to export, if it isn't exported by `src/presentation.ts`. */
  readonly presentation?: Presentation | Promise<Presentation>;

  /** The author to include in PDFs and notes. */
  readonly author?: string;

  /** Where to save exports, which can start with `~`. Defaults to `exports`. */
  readonly outputDirectory?: string;

  /** Whether PDFs and PowerPoint files have the links of objects and text. Defaults to `true`. */
  readonly links?: boolean;

  /** Renderers for custom objects. */
  readonly objectRenderers?: Record<string, BrowserCanvasObjectRenderer<any>>;

  /** PowerPoint renderers for custom objects, which are otherwise exported as images. */
  readonly powerPointObjectRenderers?: Record<string, PowerPointObjectRenderer<any>>;

  /** The format for images, frames, and the slides in notes. Defaults to `png`. */
  readonly imageFormat?: "png" | "jpeg" | "webp" | "svg";

  /** The number of frames per second of frames and video, such as 30 or 29.97. Defaults to 30. */
  readonly framesPerSecond?: number;

  /** Width of images, frames, and video, in pixels, if it's different from the presentation's. */
  readonly width?: number;

  /**
   * The number of frames to hold after each animation when exporting frames. Defaults to 1. Unused
   * for presentations with a soundtrack or slide durations, whose slides last as long as they say.
   */
  readonly animationHoldFrames?: number;

  /** Width of each slide in notes, as a proportion of the page's usable width. */
  readonly notesSlideWidth?: number;
}
