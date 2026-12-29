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
   * How many pixels to draw for each of the presentation's, across and down. For example, `2` draws
   * a 3840 × 2160 presentation at 7680 × 4320. Defaults to as many as the screen shows, or fewer
   * during animations that would be too slow.
   */
  readonly renderResolution?: number;

  /**
   * Whether to wait for every image to load before starting. By default, the presentation starts
   * once the images on its first slide are ready, and the rest load in the background.
   */
  readonly loadAllImagesBeforePresenting?: boolean;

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

  /** Whether videos can play, which they do by default. Otherwise, they only show the frame they're at. */
  readonly playVideos?: boolean;

  /**
   * Whether objects with an `onClick` or `onDrag` can be clicked and dragged. Defaults to `true`.
   */
  readonly interactive?: boolean;

  /** Whether each `link` of objects and text can be clicked. Defaults to `true`. */
  readonly links?: boolean;
}
