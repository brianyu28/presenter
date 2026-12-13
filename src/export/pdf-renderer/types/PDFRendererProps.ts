import { BrowserCanvasObjectRenderer } from "../../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { Presentation } from "../../../types/Presentation";

export interface PDFRendererProps {
  readonly presentation: Presentation;

  /** Optional author embedded in the PDF's metadata, along with the presentation's title. */
  readonly author: string | null;

  readonly objectRenderers: Record<string, BrowserCanvasObjectRenderer<any>>;
  readonly resourcePathPrefix: string;
}
