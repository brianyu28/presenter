import type { SlideObject } from "presenter";
import type { ThreeMesh, ThreeModelNodeObject } from "presenter/3d";

import type { Bounds, Point } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import {
  getCanvasBounds,
  getSceneFrame,
  getThreeApi,
  isThreeModel,
  isThreeScene,
  ThreeSceneObject,
} from "./threeApi";

/** Where an object is in a 3D scene: the mesh it is or is in, and the node it is in a model. */
interface ThreeLocation {
  readonly scene: ThreeSceneObject;
  readonly mesh: ThreeMesh;
  readonly node: ThreeModelNodeObject | null;
}

/** Where a 3D object is on the canvas, and how it moves there, in the canvas's coordinates. */
export interface ThreeMeasurement {
  readonly bounds: Bounds;
  readonly origin: Point;
  /** How far the origin moves on the canvas when the object's `x`, `y`, or `z` increase by one */
  readonly axes: readonly [Point, Point, Point];
}

/** Measures an object in a 3D scene as it was last drawn, or returns null if it isn't in one. */
export function measureThree(editor: Editor, object: SlideObject): ThreeMeasurement | null {
  const location = findThreeLocation(editor, object);
  const three = getThreeApi(editor);
  const frame = location && getSceneFrame(editor, location.scene);
  const measured =
    location && three && frame
      ? three.measureThreeObject(location.scene, location.mesh, location.node)
      : null;
  if (frame == null || measured == null) {
    return null;
  }
  const origin = frame.toCanvas(measured.origin);
  const [axisX, axisY, axisZ] = measured.axes.map((axis) => {
    const moved = frame.toCanvas({ x: measured.origin.x + axis.x, y: measured.origin.y + axis.y });
    return { x: moved.x - origin.x, y: moved.y - origin.y };
  }) as [Point, Point, Point];
  return { bounds: getCanvasBounds(frame, measured.bounds), origin, axes: [axisX, axisY, axisZ] };
}

/**
 * Returns where a 3D scene is on the canvas: the whole area that it draws in, rather than just
 * where its objects are, since that's where they can move to.
 */
export function measureScene(editor: Editor, object: SlideObject): Bounds | null {
  const frame = isThreeScene(object) ? getSceneFrame(editor, object) : null;
  return frame && getCanvasBounds(frame, { x: 0, y: 0, width: frame.width, height: frame.height });
}

/** Finds the 3D scene on the slide that an object is in, if it's in one. */
function findThreeLocation(editor: Editor, object: SlideObject): ThreeLocation | null {
  for (const scene of editor.session?.runtime.drawings.keys() ?? []) {
    if (!isThreeScene(scene)) {
      continue;
    }
    for (const mesh of scene.meshes) {
      if (mesh === object) {
        return { scene, mesh, node: null };
      }
      const node = isThreeModel(mesh) ? mesh.nodes.find((each) => each === object) : undefined;
      if (node !== undefined) {
        return { scene, mesh, node };
      }
    }
  }
  return null;
}
