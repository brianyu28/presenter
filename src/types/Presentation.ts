import { defined } from "../utils/core/defined";
import { Color } from "./Color";
import { Fill } from "./Fill";
import { Resources } from "./Resources";
import { Size } from "./Size";
import { Slide } from "./Slide";
import { SlideLayer } from "./SlideLayer";
import { SlideTransition } from "./SlideTransition";
import { Soundtrack } from "./Soundtrack";

export interface Presentation {
  /** The color behind every slide, except for ones with their own `backgroundColor`. */
  readonly backgroundColor: Fill;

  /**
   * Objects behind every slide's own, like a texture, or a function that makes them for each slide.
   * A slide can have its own `background` instead, or `null` for none.
   */
  readonly background: SlideLayer | null;

  /**
   * Objects in front of every slide's own, like a logo, or a function that makes them for each
   * slide, like its number. A slide can have its own `foreground` instead, or `null` for none.
   */
  readonly foreground: SlideLayer | null;

  /** The slides to present as part of the presentation. */
  readonly slides: Slide[];

  /** The title of the presentation. */
  readonly title: string;

  /** The resources used in the presentation. */
  readonly resources: Resources;

  /** The dimensions of the presentation's viewport. */
  readonly size: Size;

  /** Audio that plays alongside the presentation, like narration or music, which makes it a video. */
  readonly soundtrack: Soundtrack | null;

  /** How each slide leads to the next, for slides that don't set their own `transition`. */
  readonly transition: SlideTransition | null;
}

export function Presentation(props: Partial<Presentation> | null = null): Presentation {
  return {
    backgroundColor: Color.WHITE,
    background: null,
    foreground: null,
    slides: [],
    title: "Presentation",
    size: Size({ width: 3840, height: 2160 }),
    soundtrack: null,
    transition: null,
    resources: {
      images: {},
    },
    ...defined(props),
  };
}
