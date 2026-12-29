import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import type { ThreeScene } from "../../3d/objects/ThreeScene";
import { ComputedObject, getObjectDefinition, isComputedObject } from "../../computed/defineObject";
import { expandComputedObject, ExpandOptions } from "../../computed/expandComputedObject";
import { animateComputedObject } from "../../computed/transitions";
import type { Equation } from "../../equation/Equation";
import { getCurveBounds } from "../../morph/contours";
import { animatePath, animatePolygon } from "../../morph/pathMorph";
import type { Arrow } from "../../objects/Arrow";
import type { Circle } from "../../objects/Circle";
import type { Dimming } from "../../objects/Dimming";
import type { Image } from "../../objects/Image";
import type { Line } from "../../objects/Line";
import type { Path } from "../../objects/Path";
import type { Polygon } from "../../objects/Polygon";
import type { Rectangle } from "../../objects/Rectangle";
import type { SVG } from "../../objects/SVG";
import type { Text } from "../../objects/Text";
import type { Video } from "../../objects/Video";
import type { WebView } from "../../objects/WebView";
import { animateText } from "../../text/animateText";
import { getStyledUnits } from "../../text/getStyledUnits";
import { getTextBox } from "../../text/getTextBox";
import { Animate } from "../../types/Animate";
import { BoundingBox } from "../../types/BoundingBox";
import { LineRoute } from "../../types/LineRoute";
import { ObjectLoader } from "../../types/ObjectLoader";
import { ObjectType } from "../../types/ObjectType";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getBoundingBox } from "../layout/getBoundingBox";
import { getObjectBounds } from "../layout/getObjectBounds";
import { getUnion } from "../layout/getUnion";
import { getPlaceFromBox, ObjectPlace } from "../layout/objectPlace";
import { animateEquation, getEquationBounds } from "./equation/equationTransition";
import { getGroupPlace } from "./group/groupLayout";
import { animateImage, getImageSize } from "./image/imageSize";
import { animateLine, COURSE_KEYS, getLineCurves, isConnectedLine } from "./line/connectedLines";
import { getPathOverflow, MAX_CORNER_REACH } from "./path/getPathOverflow";
import { getVideoCover, getVideoStill } from "./video/videoStills";

/** What sets a kind of object apart from the others, besides how it's drawn. */
interface ObjectKind {
  /** Returns where it's drawn, and how it's turned and scaled. */
  readonly getPlace: (
    object: any,
    options: ExpandOptions,
    originalObject: SlideObject,
  ) => ObjectPlace;

  /** Returns the furthest that it can be drawn past its box, or `null` if that isn't known. */
  readonly getOverflow?: (
    object: any,
    options: ExpandOptions,
    originalObject: SlideObject,
  ) => number | null;

  /** Returns how it is partway through an animation, if it does more than blend each property. */
  readonly animate?: (
    object: any,
    props: any,
    proportion: number,
    interpolators: Animate<SlideObject>["interpolators"],
  ) => SlideObject;

  /** Returns the IDs, paths, or SVGs of images that it needs. */
  readonly getImages?: (object: any) => (string | null)[];

  /** Returns what it needs to load before it can be drawn. */
  readonly getLoad?: (object: any) => ObjectLoad | null;

  /** Whether it holds others, so it can't be drawn twice to fade from one to the other. */
  readonly isContainer?: boolean;

  /** Properties that match transitions can change in place, though they can't always be blended. */
  readonly contentKeys?: readonly string[];

  /** For part of a 3D model, its properties when it leaves the model as it is. */
  readonly restProps?: Readonly<Record<string, number>>;
}

export interface ObjectLoad {
  readonly loader: ObjectLoader;
  readonly load: () => Promise<unknown>;
}

/** Returns the box that an object is drawn in, before it's turned and scaled, if that's known. */
type GetBox = (
  object: any,
  options: ExpandOptions,
  originalObject: SlideObject,
) => BoundingBox | null;

/**
 * Places objects that are turned and scaled like most are. `hasOwn` returns whether an object uses
 * one of the properties for something else, which is left to whatever draws it.
 */
function placeBox(
  getBox: GetBox,
  hasOwn: (object: any, key: "rotation" | "scale") => boolean = () => false,
): ObjectKind["getPlace"] {
  return (object: SlideObject, options, originalObject) => {
    const getShared = (key: "rotation" | "scale", unchanged: number) =>
      hasOwn(object, key) ? unchanged : (object[key] ?? unchanged);
    return getPlaceFromBox(
      object,
      {
        rotation: options.ignoresRotation ? 0 : getShared("rotation", 0),
        scale: getShared("scale", 1),
      },
      () => getBox(object, options, originalObject),
    );
  };
}

const getAnchoredBox = ({ x, y, anchor, width, height }: Rectangle) =>
  getBoundingBox(Position({ x, y }), anchor, Size({ width, height }));

const getNoOverflow = () => 0;

const BOX: ObjectKind = { getPlace: placeBox(getAnchoredBox) };
const IMAGE: ObjectKind = {
  getPlace: placeBox((image: Image | Video, { imageById }) => {
    const size = getImageSize(image, imageById);
    return size && getBoundingBox(Position({ x: image.x, y: image.y }), image.anchor, size);
  }),
  getOverflow: getNoOverflow,
  getImages: (image: Image | Video): (string | null)[] => [image.src],
  animate: animateImage,
  // The size that an image leaves out comes from its file
  contentKeys: ["width", "height"],
};
const LINE: ObjectKind = {
  getPlace: placeBox((line: Line) =>
    // What a line is connected to is still being measured, if its ends aren't known
    isConnectedLine(line) ? null : getUnion(getLineCurves(line).map(getCurveBounds)),
  ),
  animate: animateLine,
  contentKeys: ["from", "to", "fromAnchor", "toAnchor", ...COURSE_KEYS],
};
/** A line with corners can reach past them. */
const getLineOverflow = (line: Line | Arrow) =>
  line.width *
  (line.route === LineRoute.STRAIGHT && line.points.length === 0 ? 2 : MAX_CORNER_REACH);
const getStrokeOverflow = ({ strokeWidth }: Rectangle | Circle) => strokeWidth;
const UNDRAWN: ObjectKind = { getPlace: placeBox(() => null) };
const THREE_OBJECT: ObjectKind = { ...UNDRAWN, isContainer: true };

const COMPUTED_OBJECT: ObjectKind = {
  getPlace: placeBox(
    (object: ComputedObject<object>, options, originalObject) =>
      getUnion(
        expandComputedObject(originalObject, object, options).map((child) =>
          getObjectBounds(options.getCurrentObject(child) ?? child, options),
        ),
      ),
    (object: ComputedObject<object>, key) => key in getObjectDefinition(object).defaults,
  ),
  animate: animateComputedObject,
  getLoad: (object: ComputedObject<object>) => {
    const { loader } = getObjectDefinition(object);
    return loader === undefined ? null : { loader, load: () => loader.load() };
  },
  isContainer: true,
};

/** Every built-in kind of object. How each one is drawn is in `DEFAULT_OBJECT_RENDERERS`. */
const OBJECT_KINDS: Readonly<Record<ObjectType | ThreeObjectType, ObjectKind>> = {
  [ObjectType.ARROW]: {
    ...LINE,
    getOverflow: (arrow: Arrow) => arrow.arrowheadSize + getLineOverflow(arrow),
  },
  [ObjectType.CIRCLE]: {
    getPlace: placeBox(({ x, y, anchor, radius }: Circle) =>
      getBoundingBox(Position({ x, y }), anchor, Size({ width: radius * 2, height: radius * 2 })),
    ),
    getOverflow: getStrokeOverflow,
  },
  [ObjectType.DIMMING]: {
    getPlace: placeBox(({ x, y, width, height }: Dimming) =>
      BoundingBox({ origin: Position({ x, y }), size: Size({ width, height }) }),
    ),
  },
  [ObjectType.EQUATION]: {
    getPlace: placeBox(getEquationBounds),
    animate: animateEquation,
    getLoad: ({ typesetter, latex, display }: Equation) => ({
      loader: typesetter,
      load: () => typesetter.load(latex, display),
    }),
    contentKeys: ["latex", "display", "typesetter"],
  },
  [ObjectType.GROUP]: { getPlace: getGroupPlace, isContainer: true },
  [ObjectType.IMAGE]: IMAGE,
  [ObjectType.LINE]: { ...LINE, getOverflow: getLineOverflow },
  [ObjectType.LIVE_INPUT]: UNDRAWN,
  [ObjectType.MASK]: { ...BOX, getOverflow: getNoOverflow, isContainer: true },
  [ObjectType.PATH]: {
    ...BOX,
    getOverflow: (path: Path, _, originalObject) => getPathOverflow(path, originalObject),
    animate: animatePath,
    contentKeys: ["path"],
  },
  [ObjectType.POLYGON]: {
    getPlace: placeBox(({ points }: Polygon) =>
      getUnion(points.map((origin) => ({ origin, size: Size({ width: 0, height: 0 }) }))),
    ),
    getOverflow: ({ strokeWidth }: Polygon) => strokeWidth * MAX_CORNER_REACH,
    animate: animatePolygon,
    contentKeys: ["points"],
  },
  [ObjectType.RECTANGLE]: { ...BOX, getOverflow: getStrokeOverflow },
  [ObjectType.SLIDE_OBJECT]: UNDRAWN,
  [ObjectType.SVG]: { ...BOX, getImages: ({ svg }: SVG) => [svg], getOverflow: getNoOverflow },
  [ObjectType.TEXT]: {
    getPlace: placeBox((text: Text, { ctx }) => getTextBox(text, ctx).bounds),
    // Letters can reach past their lines, and lines past a box that's too small for them
    getOverflow: (text: Text, { ctx }) => {
      const { block, bounds, style } = getTextBox(text, ctx);
      return (
        Math.max(0, ...getStyledUnits(text).map(({ fontSize }) => fontSize)) +
        Math.max(0, block.size.width - bounds.size.width) +
        Math.max(0, block.size.height - bounds.size.height) +
        style.borderWidth
      );
    },
    animate: animateText,
    contentKeys: ["text", "value", "format", "length", "paragraphs"],
  },
  [ObjectType.VIDEO]: {
    ...IMAGE,
    getImages: (video: Video) => [getVideoCover(video), getVideoStill(video)],
    // A video that's on both slides keeps playing
    contentKeys: ["width", "height", "isLooped", "isPlaying", "poster", "time"],
  },
  [ObjectType.WEB_VIEW]: {
    ...BOX,
    getImages: ({ poster }: WebView) => [poster],
    // A web view that's on both slides keeps running, so its HTML stays the same
    contentKeys: [
      ...["layer", "mount", "overflow", "pointerEvents", "poster", "releaseKeyboard", "src"],
    ],
  },
  [ThreeObjectType.BOX]: THREE_OBJECT,
  [ThreeObjectType.MODEL]: THREE_OBJECT,
  [ThreeObjectType.MODEL_MATERIAL]: { ...THREE_OBJECT, restProps: {} },
  [ThreeObjectType.MODEL_MORPH]: { ...THREE_OBJECT, restProps: { weight: 0 } },
  [ThreeObjectType.MODEL_NODE]: {
    ...THREE_OBJECT,
    restProps: {
      ...{ x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0 },
      ...{ scale: 1, scaleX: 1, scaleY: 1, scaleZ: 1 },
    },
  },
  [ThreeObjectType.PRESENTER_GROUP]: THREE_OBJECT,
  [ThreeObjectType.SCENE]: {
    ...BOX,
    getImages: ({ fallbackSrc }: ThreeScene) => [fallbackSrc],
    getOverflow: getNoOverflow,
    getLoad: (scene: ThreeScene) => ({
      loader: scene.renderer,
      load: () => scene.renderer.load(scene),
    }),
    isContainer: true,
  },
  [ThreeObjectType.SPHERE]: THREE_OBJECT,
};

/** Returns what's needed to know about an object, or `undefined` for one with a custom renderer. */
export function getObjectKind(object: SlideObject): ObjectKind | undefined {
  return isComputedObject(object)
    ? COMPUTED_OBJECT
    : OBJECT_KINDS[object.objectType as keyof typeof OBJECT_KINDS];
}

/** Returns where an object is drawn, and how it's turned and scaled, unless it has a custom renderer. */
export function getObjectPlace(
  object: SlideObject,
  options: ExpandOptions,
  originalObject: SlideObject = object,
): ObjectPlace {
  const { getPlace } = getObjectKind(object) ?? UNDRAWN;
  return getPlace(object, options, originalObject);
}
