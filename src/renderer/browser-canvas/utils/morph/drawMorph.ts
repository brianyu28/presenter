import { mix } from "../../../../morph/contours";
import { getRun, matchPieces, PieceMorph } from "../../../../morph/matchPieces";
import { getPieces, MorphPiece, OutlinedShape } from "../../../../morph/pieces";
import { BoundingBox } from "../../../../types/BoundingBox";
import { SlideObject } from "../../../../types/SlideObject";
import { MorphState, withoutMorph } from "../../../../utils/animate/morphState";
import { clamp } from "../../../../utils/core/clamp";
import { isDeepEqual } from "../../../../utils/core/isDeepEqual";
import { warnOnce } from "../../../../utils/core/warnOnce";
import { Affine, IDENTITY, transformBox } from "../../../../utils/layout/affine";
import { getObjectBounds } from "../../../../utils/layout/getObjectBounds";
import { getUnion } from "../../../../utils/layout/getUnion";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { createObjectRenderer, HeldReader, ObjectRendererOptions } from "../createObjectRenderer";
import { drawWithOpacity } from "../drawWithOpacity";
import { RenderObjectError } from "../RenderObjectError";
import { drawPieceMorph, getPieceMorphBox } from "./drawPieceMorph";
import { OutlineContext } from "./OutlineContext";
import { createOutlinePath2D } from "./OutlinePath";
import { UnsupportedDrawingError } from "./UnsupportedDrawingError";
import { watchOutlines } from "./watchOutlines";

interface Args {
  readonly ctx: UnifiedCanvasContext;
  readonly morph: MorphState;
  readonly opacity: number;
  readonly options: ObjectRendererOptions;
  /** The object that's being morphed into */
  readonly originalObject: SlideObject;
}

/** One of the objects that a morph is between, and how to draw it. */
interface Side {
  readonly object: SlideObject;
  readonly options: ObjectRendererOptions;
  /** Takes the object's coordinates to those of the object that's being drawn */
  readonly transform: Affine;
  /** How opaque the groups that only this object is in are */
  readonly opacity: number;
  /** Where masks that only this object is in cut it off, if they do */
  readonly clip: BoundingBox | null;
}

/** What a side's objects are drawn with. */
interface Outlines {
  readonly shapes: readonly (readonly OutlinedShape[])[];
  /** How opaque they are as a whole, so that what's behind another shape doesn't show through it */
  readonly opacity: number;
}

/** A piece that becomes part of an object. */
type TargetPiece = MorphPiece & { readonly target: SlideObject };

interface MadeMorph {
  /** What's morphing, to tell when any of it changes */
  readonly shapes: readonly (readonly OutlinedShape[])[];
  readonly pieces: readonly PieceMorph<TargetPiece>[];
}

/** The latest morph for each object, which is used for each frame that it's drawn in */
const madeMorphs = new WeakMap<SlideObject, MadeMorph>();

/**
 * Draws an object partway through others morphing into it. When it's one of several, each one is
 * drawn by itself, with the pieces that become part of it.
 */
export function drawMorph(args: Args): void {
  const { ctx, morph, opacity, options, originalObject } = args;
  const settled = settle(options, morph);
  if (morph.previousOpacity > 0) {
    // It was already there, so it stays where it is
    const { opacity: finalOpacity } = settled.getCurrentObject(originalObject)!;
    const drawObject = createObjectRenderer(settled);
    drawObject(originalObject, (opacity * morph.previousOpacity) / (finalOpacity || 1), ctx);
  }

  const group = getMorphGroup(morph, originalObject);
  const reader = getHeldReader(options, morph);
  const heldOptions = { ...options, ...pickReader(reader), handlers: undefined };
  const from = group.from.flatMap((object): Side[] => {
    const transform = reader.getTransform(object, originalObject);
    const parentOpacity = reader.getParentOpacity(object, originalObject);
    const clip = reader.getParentClip(object, originalObject);
    // One in a group without a size couldn't be seen
    return transform === null || parentOpacity === 0
      ? []
      : [{ object, options: heldOptions, transform, opacity: parentOpacity, clip }];
  });
  const to = group.to.flatMap((object): Side[] => {
    const transform =
      object === originalObject ? IDENTITY : settled.getTransform?.(object, originalObject);
    return transform == null
      ? []
      : [{ object, options: settled, transform, opacity: 1, clip: null }];
  });

  const outlines = getOutlines([from, to], ctx);
  if (outlines === null) {
    drawCrossfade(args, from, to);
    return;
  }
  const [start, end] = outlines;
  const pieces = getPieceMorphs(originalObject, [...start.shapes, ...end.shapes], to);
  const ownPieces = pieces.filter(({ to }) => to.target === originalObject);
  drawWithOpacity(
    ctx,
    opacity * mix(start.opacity, end.opacity, clamp(morph.progress, 0, 1)),
    () => getUnion(ownPieces.map(getPieceMorphBox)),
    (layerCtx, layerOpacity) => {
      for (const piece of ownPieces) {
        drawPieceMorph(layerCtx, options.createPath2D, piece, morph.progress, layerOpacity);
      }
    },
  );
}

/**
 * Returns which objects in a morph are matched with one of the objects that it ends with. Lists match
 * in order, and if one is longer, several of its objects go with each one in the other.
 */
function getMorphGroup<T>(
  { from, to }: { readonly from: readonly T[]; readonly to: readonly T[] },
  target: T,
): { readonly from: readonly T[]; readonly to: readonly T[] } {
  const index = to.indexOf(target);
  if (from.length >= to.length) {
    return { from: getRun(from, index, to.length), to: [target] };
  }
  for (const [i, object] of from.entries()) {
    const run = getRun(to, i, from.length);
    if (run.includes(target)) {
      return { from: [object], to: run };
    }
  }
  return { from: [], to: [target] };
}

/** Returns options that draw the objects being morphed into as they'll be at the end. */
function settle(options: ObjectRendererOptions, { to }: MorphState): ObjectRendererOptions {
  return {
    ...options,
    getCurrentObject: (object) => {
      const state = options.getCurrentObject(object);
      return state !== undefined && to.includes(object) ? withoutMorph(state) : state;
    },
  };
}

function getHeldReader({ readHeld }: ObjectRendererOptions, { objectState }: MorphState) {
  return (
    readHeld?.(objectState) ?? {
      getCurrentObject: <T extends SlideObject>(object: T) =>
        objectState.get(object) as T | undefined,
      getParentClip: () => null,
      getParentOpacity: () => 1,
      getTransform: () => IDENTITY,
    }
  );
}

function pickReader({ getCurrentObject, getTransform }: HeldReader) {
  return { getCurrentObject, getTransform };
}

/** Returns the outlines of the objects on both sides, or `null` if any of them don't have outlines. */
function getOutlines(
  sides: readonly [from: readonly Side[], to: readonly Side[]],
  ctx: UnifiedCanvasContext,
): [from: Outlines, to: Outlines] | null {
  try {
    const [from, to] = sides;
    return [getSideOutlines(from, ctx), getSideOutlines(to, ctx)];
  } catch (error) {
    // Renderers report errors as the object that failed, with what went wrong as the cause
    let cause: unknown = error;
    while (cause instanceof RenderObjectError) {
      cause = cause.cause;
    }
    if (!(cause instanceof UnsupportedDrawingError)) {
      warnOnce(`An object can't morph, so it fades instead: ${String(cause)}`);
    }
    return null;
  }
}

function getSideOutlines(side: readonly Side[], ctx: UnifiedCanvasContext): Outlines {
  const opacities = side.map(
    ({ object, opacity, options }) => opacity * (options.getCurrentObject(object)?.opacity ?? 0),
  );
  // One object fades as a whole, but separate ones each fade by themselves where they overlap
  const [first = 1] = opacities;
  const shared = side.length === 1 && first > 0 ? first : 1;
  const shapes = side.map(({ clip, object, opacity, options, transform }) => {
    const context = OutlineContext.create(ctx, transform, clip);
    const drawObject = createObjectRenderer({
      ...options,
      createPath2D: createOutlinePath2D[ctx.type],
      handlers: undefined,
      objectRenderers: watchOutlines(options.objectRenderers, context),
      webViews: undefined,
    });
    const outlineCtx = {
      type: ctx.type,
      context,
      // Transparency is kept with each shape, instead of being drawn in a layer of its own
      layerBudget: { remaining: 0 },
    } as unknown as UnifiedCanvasContext;
    drawObject(object, opacity / shared, outlineCtx);
    return context.shapes;
  });
  return { shapes, opacity: shared };
}

function getPieceMorphs(
  originalObject: SlideObject,
  shapes: readonly (readonly OutlinedShape[])[],
  to: readonly Side[],
): readonly PieceMorph<TargetPiece>[] {
  const made = madeMorphs.get(originalObject);
  if (made !== undefined && isDeepEqual(made.shapes, shapes)) {
    return made.pieces;
  }
  const fromCount = shapes.length - to.length;
  const fromPieces = shapes.slice(0, fromCount).flat().flatMap(getPieces);
  const toPieces = shapes
    .slice(fromCount)
    .flatMap((list, index) =>
      list.flatMap(getPieces).map((piece) => ({ ...piece, target: to[index]!.object })),
    );
  const pieces =
    toPieces.length === 0
      ? // Nothing takes their place, so they only fade
        matchPieces(
          fromPieces,
          fromPieces.map((piece) => ({ ...piece, opacity: 0, target: originalObject })),
        )
      : matchPieces(fromPieces, toPieces);
  madeMorphs.set(originalObject, { shapes, pieces });
  return pieces;
}

/** Fades from some objects to others, while both go from the box that the first were in to the next. */
function drawCrossfade(
  { ctx, morph, opacity, options, originalObject }: Args,
  from: readonly Side[],
  to: readonly Side[],
): void {
  const progress = Math.min(1, Math.max(0, morph.progress));
  const [fromBox, toBox] = [from, to].map((side) => getSideBox(side, ctx, options.imageById));
  const draw = (side: readonly Side[], amount: number, movement: Affine) => {
    for (const { clip, object, opacity: sideOpacity, options: sideOptions, transform } of side) {
      ctx.context.save();
      ctx.context.transform(...movement);
      if (clip !== null) {
        ctx.context.beginPath();
        ctx.context.rect(clip.origin.x, clip.origin.y, clip.size.width, clip.size.height);
        ctx.context.clip();
      }
      ctx.context.transform(...transform);
      createObjectRenderer(sideOptions)(object, opacity * sideOpacity * amount, ctx);
      ctx.context.restore();
    }
  };
  const canMove = fromBox != null && toBox != null;
  // Only one of the objects draws the ones that are leaving, or they'd be drawn more than once
  if (to[0]?.object === originalObject) {
    draw(from, 1 - progress, canMove ? getMovement(fromBox, toBox, progress) : IDENTITY);
  }
  draw(
    to.filter(({ object }) => object === originalObject),
    progress,
    canMove ? getMovement(toBox, fromBox, 1 - progress) : IDENTITY,
  );
}

function getSideBox(
  side: readonly Side[],
  ctx: UnifiedCanvasContext,
  imageById: ObjectRendererOptions["imageById"],
): BoundingBox | null {
  return getUnion(
    side.map(({ object, options, transform }) => {
      const { getCurrentObject, getTransform, slideSize } = options;
      const bounds = getObjectBounds(
        getCurrentObject(object) ?? object,
        { ctx, getCurrentObject, getTransform, imageById, slideSize },
        object,
      );
      return bounds && transformBox(transform, bounds);
    }),
  );
}

/** Returns what moves and resizes one box partway to another. */
function getMovement(from: BoundingBox, to: BoundingBox, amount: number): Affine {
  const getScale = (key: "width" | "height") =>
    from.size[key] === 0 ? 1 : 1 + (to.size[key] / from.size[key] - 1) * amount;
  const [scaleX, scaleY] = [getScale("width"), getScale("height")];
  return [
    scaleX,
    0,
    0,
    scaleY,
    from.origin.x + (to.origin.x - from.origin.x) * amount - from.origin.x * scaleX,
    from.origin.y + (to.origin.y - from.origin.y) * amount - from.origin.y * scaleY,
  ];
}
