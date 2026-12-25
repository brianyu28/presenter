import { defined } from "../utils/core/defined";
import { Color } from "./Color";
import { Resources } from "./Resources";
import { Size } from "./Size";
import { Slide } from "./Slide";
import { SlideTransition } from "./SlideTransition";
import { Soundtrack } from "./Soundtrack";

export interface Presentation {
  /** The background color of the presentation. */
  readonly backgroundColor: Color;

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
