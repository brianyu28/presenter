import { existsSync } from "fs";

import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import { isComputedObject } from "../../computed/defineObject";
import { getLiveProps } from "../../live/values/resolveLiveValues";
import { Chart } from "../../objects/Chart";
import { Group } from "../../objects/Group";
import type { Line } from "../../objects/Line";
import type { Mask } from "../../objects/Mask";
import { Table } from "../../objects/Table";
import type { Text } from "../../objects/Text";
import type { Video } from "../../objects/Video";
import type { WebView } from "../../objects/WebView";
import type {
  BrowserCanvasObjectRenderer,
  BrowserCanvasObjectRendererArgs,
} from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import type { UnifiedCanvasContext } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { DEFAULT_OBJECT_RENDERERS } from "../../renderer/browser-canvas/utils/defaultObjectRenderers";
import { drawSlide } from "../../renderer/browser-canvas/utils/drawSlide";
import { getSlideTransform } from "../../renderer/browser-canvas/utils/getSlideTransform";
import { RenderObjectError } from "../../renderer/browser-canvas/utils/RenderObjectError";
import { getPlainText } from "../../text/getPlainText";
import { getStyledUnits } from "../../text/getStyledUnits";
import { getTextBox } from "../../text/getTextBox";
import { getTextContent } from "../../text/getTextContent";
import { AnimationType } from "../../types/AnimationType";
import type { BoundingBox } from "../../types/BoundingBox";
import { ObjectType } from "../../types/ObjectType";
import type { Presentation } from "../../types/Presentation";
import type { Size } from "../../types/Size";
import type { Slide } from "../../types/Slide";
import type { SlideObject } from "../../types/SlideObject";
import { getAnimationParts } from "../../utils/animate/getAnimationParts";
import { getAnimationTimings } from "../../utils/animate/getAnimationSchedule";
import { isUrl } from "../../utils/image/isUrl";
import { isFlat, transformBox } from "../../utils/layout/affine";
import { getObjectBounds } from "../../utils/layout/getObjectBounds";
import {
  describeObject,
  type PresentationProblem,
} from "../../utils/presentation/findPresentationProblems";
import { getPresentationObjects } from "../../utils/presentation/getPresentationObjects";
import { getShownSlides } from "../../utils/presentation/getShownSlides";
import { prepareObjects } from "../../utils/presentation/prepareObjects";
import { createCanvasElement } from "../utils/createCanvasElement";
import { createPath2D } from "../utils/createPath2D";
import { getSkiaCanvas, loadSkiaCanvas } from "../utils/exportPackages";
import { getImagePath } from "../utils/getImagePath";
import { getUnifiedContext } from "../utils/getUnifiedContext";
import { loadPresentationImages } from "../utils/loadPresentationImages";
import { getCountText } from "./format";
import type { Project } from "./types";

type Report = (problem: PresentationProblem) => void;

/** Smallest distance that counts as going past an edge, in pixels. */
const TOLERANCE = 2;

/** Names for fonts that stand for whichever one a computer has. */
const GENERIC_FONT = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+)$/;

/** Reports a problem with an object on the slide, or something in it. */
type ObjectReport = (object: SlideObject, problem: Omit<PresentationProblem, "slideIndex">) => void;

/** Draws every build without showing it, to report what's wrong with how the slides look. */
export async function findDrawingProblems(
  { config, presentation, publicDirectory }: Project,
  report: Report,
): Promise<void> {
  await loadSkiaCanvas();
  await prepareObjects(presentation);
  const imageById = await loadPresentationImages(presentation, publicDirectory, ({ message }) =>
    report({ slideIndex: null, message: `${message}.` }),
  );
  findMissingVideos(presentation, publicDirectory, report);
  findMissingFonts(presentation, report);

  // Scenes are drawn in a browser, and what's in them isn't checked
  const objectRenderers = {
    ...DEFAULT_OBJECT_RENDERERS,
    [ThreeObjectType.SCENE]: () => {},
    ...config.objectRenderers,
  };
  // Problems with what's behind or in front of every slide, which are only reported once
  const layerProblems = new Set<string>();
  getShownSlides(presentation).forEach((slide, slideIndex) => {
    const ownObjects = new Set(presentation.slides[slideIndex]!.objects);
    const isRepeated = (object: SlideObject, message: string): boolean => {
      if (ownObjects.has(object)) {
        return false;
      }
      const isReported = layerProblems.has(message);
      layerProblems.add(message);
      return isReported;
    };
    const reportOnce: ObjectReport = (object, problem) => {
      if (!isRepeated(object, problem.message)) {
        report({ slideIndex, ...problem });
      }
    };
    const check = new SlideCheck(slide, reportOnce);
    const skippedObjects = new Set<SlideObject>();
    const draw = (buildIndex: number, buildTime: number | null): void => {
      try {
        drawSlide({
          ctx: getUnifiedContext(createCanvasElement(presentation.size).getContext("2d")),
          presentation,
          slideIndex,
          buildIndex,
          buildTime,
          createPath2D,
          imageById,
          objectRenderers: check.watch(objectRenderers, buildTime === null),
          skippedObjects,
        });
      } catch (error) {
        if (!(error instanceof RenderObjectError)) {
          throw error;
        }
        const cause = error.cause instanceof Error ? error.cause.message : String(error.cause);
        reportOnce(check.slideObject ?? error.object, {
          buildIndex,
          message: `${describeObject(error.object)} couldn't be drawn: ${cause}`,
        });
        skippedObjects.add(error.object);
        check.shown.add(error.object);
        draw(buildIndex, buildTime);
      }
    };

    for (let buildIndex = 0; buildIndex <= slide.animations.length; buildIndex++) {
      draw(buildIndex, null);
    }
    // An object could also come and go within a build
    slide.animations.forEach((animations, index) => {
      const times = new Set(
        getAnimationTimings(animations).flatMap(({ changeTime, endTime }) =>
          Array.from({ length: 10 }, (_, i) => endTime - ((endTime - changeTime) * i) / 10),
        ),
      );
      for (const time of times) {
        if (check.findHidden().length > 0) {
          draw(index + 1, time);
        }
      }
    });
    const hidden = check
      .findHidden()
      .filter((object) => !isRepeated(object, `${describeObject(object)} is never visible.`));
    for (const message of getHiddenMessages(hidden)) {
      report({ slideIndex, message });
    }
  });
}

/** Says which objects are never visible, with a single message for all of the same kind. */
function getHiddenMessages(objects: readonly SlideObject[]): string[] {
  return [...new Set(objects.map(({ objectType }) => objectType))].map((type) => {
    const [first, ...others] = objects.filter(({ objectType }) => objectType === type);
    const name = describeObject(first!);
    return others.length === 0
      ? `${name} is never visible.`
      : `${name} and ${getCountText(others.length, "other")} like it are never visible.`;
  });
}

/** Finds videos that would only be missed while presenting, like ones with posters. */
function findMissingVideos(
  presentation: Presentation,
  publicDirectory: string,
  report: Report,
): void {
  const sources = getPresentationObjects(presentation)
    .filter((object): object is Video => object.objectType === ObjectType.VIDEO)
    .flatMap(({ src }) => (src ? [getImagePath(src, publicDirectory)] : []));
  for (const path of new Set(sources)) {
    if (!isUrl(path) && !existsSync(path)) {
      report({ slideIndex: null, message: `Could not load video: ${path}.` });
    }
  }
}

/** Exports use the computer's own fonts, as well as any that `presenter.config.ts` loads. */
function findMissingFonts(presentation: Presentation, report: Report): void {
  const { FontLibrary } = getSkiaCanvas();
  const installed = new Set(FontLibrary.families.map((family) => family.toLowerCase()));
  const families = new Set(
    getPresentationObjects(presentation)
      .filter((object) => object.objectType === ObjectType.TEXT)
      .flatMap((text) => getStyledUnits(text as Text).map(({ fontFamily }) => fontFamily)),
  );
  for (const family of families) {
    const names = family.split(",").map((name) => name.trim().replace(/^["']|["']$/g, ""));
    if (!names.some((name) => GENERIC_FONT.test(name) || installed.has(name.toLowerCase()))) {
      const message = `The font "${names[0]}" isn't installed, so exports use another one.`;
      report({ slideIndex: null, message });
    }
  }
}

/** Looks at each object on a slide as it's drawn. */
class SlideCheck {
  /** Objects that have been visible at some point */
  readonly shown = new Set<SlideObject>();
  /** Whether the current object is in a mask, or a group that moves, so it can go past the edges */
  private isScrolled = false;
  /** What's drawing the current object, like a `Code` */
  private computedObject: SlideObject | null = null;
  /** The object on the slide that's being drawn, or that holds what is */
  slideObject: SlideObject | null = null;
  private readonly movingObjects: ReadonlySet<SlideObject>;

  constructor(
    private readonly slide: Slide,
    private readonly report: ObjectReport,
  ) {
    this.movingObjects = new Set(
      slide.animations
        .flatMap(getAnimationParts)
        .flatMap((part) =>
          part.type !== AnimationType.PAUSE && ["x", "y", "scale"].some((key) => key in part.props)
            ? [part.object]
            : [],
        ),
    );
  }

  /** Returns renderers that check each object before drawing it. */
  watch(
    renderers: Record<string, BrowserCanvasObjectRenderer<any>>,
    isBuildDone: boolean,
  ): Record<string, BrowserCanvasObjectRenderer<any>> {
    // An object that couldn't be drawn could have left this set
    this.isScrolled = false;
    this.computedObject = null;
    this.slideObject = null;
    const watch =
      (render: BrowserCanvasObjectRenderer<any>): BrowserCanvasObjectRenderer<any> =>
      (args) => {
        const { computedObject, isScrolled, slideObject } = this;
        this.slideObject ??= args.originalObject;
        if (isComputedObject(args.object)) {
          this.computedObject = args.object;
        }
        this.isScrolled ||= this.movingObjects.has(args.originalObject);
        this.checkObject(args, isBuildDone);
        this.isScrolled ||= args.object.objectType === ObjectType.MASK;
        render(args);
        Object.assign(this, { computedObject, isScrolled, slideObject });
      };
    // Renderers for computed objects are found by a symbol
    return Object.fromEntries(
      Reflect.ownKeys(renderers).map((key) => [key, watch(renderers[key as string]!)]),
    );
  }

  /**
   * Returns the objects that haven't been visible yet. Unused parts of groups are left out, and so
   * are objects that live values can show.
   */
  findHidden(): SlideObject[] {
    return this.slide.objects.filter(
      (object) =>
        !this.shown.has(object) &&
        !UNDRAWN_TYPES.has(object.objectType) &&
        getLiveProps(object) === null,
    );
  }

  private checkObject(
    args: BrowserCanvasObjectRendererArgs<SlideObject>,
    isBuildDone: boolean,
  ): void {
    const { buildIndex, ctx, object, opacity, originalObject, place, slideSize } = args;
    const transform = getSlideTransform(ctx, slideSize);
    const toSlide = (box: BoundingBox | null) => box && transformBox(transform, box);
    const box = toSlide(place.getBox());
    if (
      opacity * object.opacity === 0 ||
      isUndrawn(object) ||
      isFlat(transform) ||
      (box !== null && !isOnSlide(box, slideSize))
    ) {
      return;
    }
    this.shown.add(originalObject);
    if (!isBuildDone) {
      return;
    }

    const name = describeObject(object);
    if (object.objectType === ObjectType.WEB_VIEW && (object as WebView).poster === null) {
      this.report(this.slideObject!, {
        message: `${name} has no poster, so exports leave it blank.`,
      });
    }
    const isText =
      object.objectType === ObjectType.TEXT &&
      getPlainText(getTextContent(object as Text)).trim() !== "";
    // Code is drawn in a mask, which can be larger than the code is
    const isMasked = object.objectType === ObjectType.MASK && this.computedObject !== null;
    if (box === null || !(isText || isMasked || WHOLE_TYPES.has(object.objectType))) {
      return;
    }
    const contentBox = isMasked
      ? toSlide(getObjectBounds(Group((object as Mask).objects), args))
      : box;
    const problems = [
      ...(isText
        ? [[getDistancePastBox(object as Text, ctx), "past the bottom of its box"] as const]
        : []),
      ...(this.isScrolled || contentBox === null
        ? []
        : getDistancesPastSlide([box, contentBox], slideSize)),
    ].filter(([distance]) => distance > TOLERANCE);
    for (const [distance, where] of problems) {
      const source = isMasked ? describeObject(this.computedObject!) : name;
      this.report(this.slideObject!, {
        buildIndex,
        message: `${source} goes ${Math.round(distance)} px ${where}.`,
      });
    }
    // What's in it is past the edge too
    this.isScrolled ||= problems.length > 0;
  }
}

/** Objects that are checked as a whole, since their labels alone don't say where they end. */
const WHOLE_TYPES: ReadonlySet<string> = new Set(
  [Chart, Table].map(({ definition }) => definition.type),
);

/** Objects that are never drawn themselves. */
const UNDRAWN_TYPES: ReadonlySet<string> = new Set([
  ObjectType.LIVE_INPUT,
  ObjectType.SLIDE_OBJECT,
]);

/** Whether nothing of an object is drawn yet, like text that hasn't been typed. */
function isUndrawn(object: SlideObject): boolean {
  const { drawn, length, paragraphs } = object as Partial<Text> & Partial<Pick<Line, "drawn">>;
  return drawn === 0 || length === 0 || paragraphs === 0;
}

function isOnSlide({ origin, size }: BoundingBox, slideSize: Size): boolean {
  return (
    origin.x <= slideSize.width &&
    origin.y <= slideSize.height &&
    origin.x + size.width >= 0 &&
    origin.y + size.height >= 0
  );
}

/** Returns how far past each edge of the slide something goes, where it's in all of the boxes. */
function getDistancesPastSlide(
  boxes: readonly BoundingBox[],
  slideSize: Size,
): [distance: number, where: string][] {
  const getLeast = (getDistance: (box: BoundingBox) => number) =>
    Math.min(...boxes.map(getDistance));
  return [
    [getLeast(({ origin }) => -origin.x), "past the left of the slide"],
    [getLeast(({ origin }) => -origin.y), "past the top of the slide"],
    [
      getLeast(({ origin, size }) => origin.x + size.width - slideSize.width),
      "past the right of the slide",
    ],
    [
      getLeast(({ origin, size }) => origin.y + size.height - slideSize.height),
      "past the bottom of the slide",
    ],
  ];
}

/** Returns how much too tall text is for its box, if the box has a size, rather than fitting it. */
function getDistancePastBox(text: Text, ctx: UnifiedCanvasContext): number {
  const { block, bounds, style } = getTextBox(text, ctx);
  const distance = block.size.height + style.paddingY * 2 - bounds.size.height;
  // The space above and below a line's letters can go past without anything looking wrong
  return distance > text.fontSize / 2 ? distance : 0;
}
