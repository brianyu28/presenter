import type { LiveOptions } from "../../../live/client/LiveOptions";
import { Presentation } from "../../../types/Presentation";
import { SlideObject } from "../../../types/SlideObject";
import { BrowserCanvasObjectRenderer } from "./BrowserCanvasObjectRenderer";

export interface BrowserCanvasRendererProps {
  readonly presentation: Presentation;
  readonly element: HTMLElement;
  readonly objectRenderers: Record<string, BrowserCanvasObjectRenderer<SlideObject>>;

  readonly cacheDurationMinutes: number;
  readonly scale: number;

  /**
   * Makes the presentation live, for a phone remote and audience responses: `true`, or options such
   * as a relay's `url`. Presentations aren't live unless this is set.
   */
  readonly live?: LiveOptions | boolean;

  /**
   * Whether buttons for changing slides, the navigator and full screen appear over the
   * presentation when the pointer moves. Defaults to `true`.
   */
  readonly controls?: boolean;

  /**
   * Whether people can select and copy the text on slides. Text can only be selected while nothing
   * is animating, and only once it has appeared. Defaults to `true`.
   */
  readonly textSelection?: boolean;
}
