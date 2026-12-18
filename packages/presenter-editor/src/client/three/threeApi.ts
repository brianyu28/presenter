import type { SlideObject } from "presenter";
import type {
  PresenterThreeApi,
  ThreeModelObject,
  ThreeSceneObject,
  ThreeScenePick,
} from "presenter/3d";

import { getAnchorFractions } from "../canvas/handles";
import type { Bounds, Point } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import { getChildren } from "../session/objects";

export type { ThreeScenePick };

/** What the presentation's own copy of Presenter.js 3D can say about its scenes. */
export type ThreeApi = PresenterThreeApi;

/** A part of a model's file, as Presenter.js 3D describes it once the model has loaded. */
export type InspectedPart = NonNullable<ReturnType<ThreeApi["inspectModel"]>>["nodes"][number];

export type { ThreeModelObject, ThreeSceneObject };

/** Something in a model that the code changes, found by its name, path, or ID from Blender. */
export interface ThreeModelTarget extends SlideObject {
  readonly name: string | null;
  readonly path?: string | readonly string[] | null;
  readonly presenterId?: string | null;
}

/** Objects that go in a scene's `meshes` */
const THREE_MESH_TYPES = new Set(["ThreeBox", "ThreeSphere", "ThreeModel", "ThreePresenterGroup"]);

export function getThreeApi(editor: Editor): ThreeApi | null {
  const window = editor.frame.element.contentWindow as
    (Window & { presenterThree?: ThreeApi }) | null;
  return window?.presenterThree ?? null;
}

/**
 * Returns the presentation's own copy of Presenter.js 3D, loading it if the presentation doesn't use
 * it yet. Returns null if it can't, like when the presentation's version of Presenter.js only loads
 * it with renderers of its own.
 */
export async function loadThreeApi(editor: Editor): Promise<ThreeApi | null> {
  if (getThreeApi(editor) !== null) {
    return getThreeApi(editor);
  }
  try {
    await editor.frame.session?.runtime.loadThree();
  } catch (error) {
    console.warn(error);
  }
  return getThreeApi(editor);
}

export function isThreeScene(object: SlideObject | null | undefined): object is ThreeSceneObject {
  return object?.objectType === "ThreeScene";
}

export function isThreeModel(object: SlideObject | null | undefined): object is ThreeModelObject {
  return object?.objectType === "ThreeModel";
}

/** Whether an object is one of a scene's meshes. */
export function isThreeMesh({ objectType }: { readonly objectType: string }): boolean {
  return THREE_MESH_TYPES.has(objectType);
}

/** Whether an object is placed in 3D, so it can be moved, turned, and scaled in its scene. */
export function isPlacedInThree(object: { readonly objectType: string }): boolean {
  return isThreeMesh(object) || object.objectType === "ThreeModelNode";
}

/** Whether an object is in a 3D scene, rather than drawn on the slide by itself. */
export function isInThreeScene(object: { readonly objectType: string }): boolean {
  return (
    isPlacedInThree(object) ||
    object.objectType === "ThreeModelMaterial" ||
    object.objectType === "ThreeModelMorph"
  );
}

/** Returns the 3D scenes among objects, including the ones in groups. */
export function findThreeScenes(objects: readonly SlideObject[]): ThreeSceneObject[] {
  return objects.flatMap((object) =>
    isThreeScene(object) ? [object] : findThreeScenes(getChildren(object)),
  );
}

/** Where a scene is drawn, which converts between the canvas and the scene's own area. */
export interface SceneFrame {
  readonly width: number;
  readonly height: number;
  /** Converts a point in the scene, in the slide's units from its top left corner, to the canvas */
  readonly toCanvas: (point: Point) => Point;
  readonly fromCanvas: (point: Point) => Point;
}

/** Returns where a scene was last drawn, or null if it wasn't. */
export function getSceneFrame(editor: Editor, scene: ThreeSceneObject): SceneFrame | null {
  const drawing = editor.session?.runtime.drawings.get(scene);
  if (drawing === undefined) {
    return null;
  }
  const { anchor, height, width, x, y } = scene;
  const fractions = getAnchorFractions(anchor);
  const left = x - fractions.x * width;
  const top = y - fractions.y * height;
  const inverse = drawing.transform.inverse();
  return {
    width,
    height,
    toCanvas: (point) => {
      const { x, y } = drawing.transform.transformPoint({ x: left + point.x, y: top + point.y });
      return { x, y };
    },
    fromCanvas: (point) => {
      const { x, y } = inverse.transformPoint(point);
      return { x: x - left, y: y - top };
    },
  };
}

/** Returns the box on the canvas around a box in a scene, which could be turned on the canvas. */
export function getCanvasBounds(frame: SceneFrame, { height, width, x, y }: Bounds): Bounds {
  const corners = [
    { x, y },
    { x: x + width, y },
    { x, y: y + height },
    { x: x + width, y: y + height },
  ].map(frame.toCanvas);
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}
