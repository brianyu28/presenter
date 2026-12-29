import { BrowserCanvasObjectRenderer } from "../../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { Presentation } from "../../../types/Presentation";

export interface PDFRendererProps {
  readonly presentation: Presentation;

  /** Optional author embedded in the PDF's metadata, along with the presentation's title. */
  readonly author: string | null;

  /** Whether objects and text with a `link` can be clicked. Defaults to `true`. */
  readonly links: boolean;

  readonly objectRenderers: Record<string, BrowserCanvasObjectRenderer<any>>;
  readonly resourcePathPrefix: string;
}
