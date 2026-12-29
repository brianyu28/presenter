import { BrowserCanvasObjectRenderer } from "../../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { Presentation } from "../../../types/Presentation";
import { PowerPointObjectRenderer } from "./PowerPointObjectRenderer";

export interface PowerPointRendererProps {
  readonly presentation: Presentation;
  readonly objectRenderers: Record<string, PowerPointObjectRenderer<any>>;

  /**
   * The same object renderers that are used in the browser. Custom objects without their own
   * PowerPoint renderer are exported as images drawn by these renderers.
   */
  readonly canvasObjectRenderers: Record<string, BrowserCanvasObjectRenderer<any>>;

  /** Whether objects and text with a `link` can be clicked. Defaults to `true`. */
  readonly links: boolean;

  readonly pixelsPerInch: number;
  readonly resourcePathPrefix: string;
}
