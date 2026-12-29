import type pptxgenjs from "pptxgenjs";

import type { ExpandOptions } from "../../../computed/expandComputedObject";
import { UnifiedCanvasContext } from "../../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { UnifiedImage } from "../../../renderer/browser-canvas/types/UnifiedImage";
import { Link } from "../../../types/Link";
import { Size } from "../../../types/Size";
import { SlideObject } from "../../../types/SlideObject";
import { ObjectTransform } from "./ObjectTransform";

export interface PowerPointObjectRendererArgs<T extends SlideObject> {
  readonly ctx: UnifiedCanvasContext;
  /** The files that images draw, which have the sizes that images can leave out. */
  readonly imageById: Record<string, UnifiedImage>;
  readonly imagePathById: Record<string, string>;
  readonly powerpoint: pptxgenjs;
  readonly slide: pptxgenjs.Slide;
  readonly object: T;
  /** Stable object reference before animations are applied. */
  readonly originalObject: SlideObject;
  readonly opacity: number;
  readonly pixelsPerInch: number;
  /** The directory that files are in, unless they have a whole URL */
  readonly resourcePathPrefix: string;
  readonly slideSize: Size;
  readonly transform: ObjectTransform;

  /** Returns how an object on the slide is now, or `undefined` for objects that aren't on it. */
  readonly getCurrentObject: <T extends SlideObject>(object: T) => T | undefined;

  /** Returns PowerPoint's version of a link, or `undefined` if there isn't one or links are off. */
  readonly getHyperlink: (link: Link | null | undefined) => pptxgenjs.HyperlinkProps | undefined;

  /** Returns how to go from the coordinates that one object is in to those that another is in. */
  readonly getTransform?: ExpandOptions["getTransform"];

  readonly renderObject: (
    object: SlideObject,
    transform: ObjectTransform,
    overallOpacity: number,
  ) => void;

  /**
   * Draws an object the same way as in the browser, and adds it to the slide as an image. Used for
   * anything that PowerPoint doesn't have its own version of.
   */
  readonly renderAsImage: (
    object: SlideObject,
    transform: ObjectTransform,
    overallOpacity: number,
  ) => void;
}

export type PowerPointObjectRenderer<T extends SlideObject> = (
  args: PowerPointObjectRendererArgs<T>,
) => void;
