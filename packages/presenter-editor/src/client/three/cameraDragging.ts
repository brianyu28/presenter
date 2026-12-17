import type { Point } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import { pickInScene } from "./picking";
import { getSceneFrame, isThreeScene, ThreeSceneObject } from "./threeApi";
import { dragValues } from "./valueDrag";

type Vector = [number, number, number];

const CAMERA_KEYS = ["cameraX", "cameraY", "cameraZ", "targetX", "targetY", "targetZ"] as const;

/** How close the camera can get to looking straight up or down, in radians, to stay upright */
const MINIMUM_POLAR_ANGLE = 0.001;

/**
 * Returns the selected 3D scene, if a point is in it where nothing is, so that dragging there moves
 * its camera instead of the scene.
 */
export function findCameraScene(editor: Editor, point: Point): ThreeSceneObject | null {
  const { selection } = editor;
  const scene = selection.main?.object;
  if (!isThreeScene(scene) || selection.hasExtras) {
    return null;
  }
  const frame = getSceneFrame(editor, scene);
  const inScene = frame?.fromCanvas(point);
  if (
    frame == null ||
    inScene === undefined ||
    inScene.x < 0 ||
    inScene.y < 0 ||
    inScene.x > frame.width ||
    inScene.y > frame.height
  ) {
    return null;
  }
  // Something on top of the scene, or in it, is dragged instead
  const picked = selection.pick(point)?.object ?? null;
  const isEmpty = (picked === null || picked === scene) && !pickInScene(editor, scene, point);
  return isEmpty ? scene : null;
}

/**
 * Moves the camera of the selected 3D scene, if the pointer is pressed where nothing is in it:
 * dragging turns it around the point that it looks at, Shift moves it sideways along with that
 * point, and Option moves it closer or further away. Returns whether it did.
 */
export function startCameraDrag(editor: Editor, event: PointerEvent): boolean {
  const { edits, source, stage } = editor;
  const scene = findCameraScene(editor, stage.getPoint(event));
  const frame = scene && getSceneFrame(editor, scene);
  if (scene === null || frame == null) {
    return false;
  }
  event.preventDefault();
  const state = source.getEditedState(scene);
  const start = CAMERA_KEYS.map((key) => Number(state[key]));
  if (edits.isBusy || !start.every(Number.isFinite)) {
    return true;
  }
  const camera = start.slice(0, 3) as Vector;
  const target = start.slice(3) as Vector;
  const fov = Number(state["cameraFov"]);
  // An orthographic camera shows a set height, or what a perspective one would at its distance
  const orthographicHeight =
    state["cameraType"] === "Orthographic" ? Number(state["cameraOrthographicHeight"]) : 0;
  const toScene = (point: Point) =>
    frame.fromCanvas(stage.getPoint({ clientX: point.x, clientY: point.y }));

  dragValues(editor, event, scene, (pointer, previous, { altKey, shiftKey }) => {
    const from = toScene(previous);
    const to = toScene(pointer);
    // How far the pointer moved, compared with the scene's height
    const moveX = (to.x - from.x) / frame.height;
    const moveY = (to.y - from.y) / frame.height;
    const offset = subtract(camera, target);
    if (shiftKey) {
      // Things at the point that the camera looks at follow the pointer exactly
      const viewHeight =
        orthographicHeight > 0
          ? orthographicHeight
          : 2 * getLength(offset) * Math.tan(((Number.isFinite(fov) ? fov : 50) * Math.PI) / 360);
      const { right, up } = getCameraAxes(offset);
      const shift = add(scale(right, -moveX * viewHeight), scale(up, moveY * viewHeight));
      camera.splice(0, 3, ...add(camera, shift));
      target.splice(0, 3, ...add(target, shift));
    } else if (altKey) {
      // Dragging up moves closer
      camera.splice(0, 3, ...add(target, scale(offset, Math.exp(moveY * 2))));
    } else if (getLength(offset) > 0) {
      // Dragging across the whole scene turns all the way around, like in other 3D apps
      const distance = getLength(offset);
      const azimuth = Math.atan2(offset[0], offset[2]) - moveX * Math.PI * 2;
      const polar = Math.min(
        Math.PI - MINIMUM_POLAR_ANGLE,
        Math.max(MINIMUM_POLAR_ANGLE, Math.acos(offset[1] / distance) - moveY * Math.PI * 2),
      );
      const turned: Vector = [
        distance * Math.sin(polar) * Math.sin(azimuth),
        distance * Math.cos(polar),
        distance * Math.sin(polar) * Math.cos(azimuth),
      ];
      camera.splice(0, 3, ...add(target, turned));
    }
    // Only what changed is written, so that the code doesn't get options that it didn't need
    const values = [...camera, ...target].map((value) => Number(value.toFixed(2)));
    return Object.fromEntries(
      CAMERA_KEYS.flatMap((key, index) =>
        values[index] === start[index] ? [] : [[key, values[index]!]],
      ),
    );
  });
  return true;
}

/** Returns which ways are right and up on the screen, for a camera looking at a point. */
function getCameraAxes(offset: Vector): { readonly right: Vector; readonly up: Vector } {
  const forward = scale(offset, -1 / Math.max(getLength(offset), 1e-9));
  // The camera stays upright, unless it's looking straight up or down
  const side = cross(forward, [0, 1, 0]);
  const right = getLength(side) < 1e-6 ? ([1, 0, 0] as Vector) : scale(side, 1 / getLength(side));
  return { right, up: cross(right, forward) };
}

function add(first: Vector, second: Vector): Vector {
  return [first[0] + second[0], first[1] + second[1], first[2] + second[2]];
}

function subtract(first: Vector, second: Vector): Vector {
  return [first[0] - second[0], first[1] - second[1], first[2] - second[2]];
}

function scale(vector: Vector, factor: number): Vector {
  return [vector[0] * factor, vector[1] * factor, vector[2] * factor];
}

function cross([ax, ay, az]: Vector, [bx, by, bz]: Vector): Vector {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function getLength(vector: Vector): number {
  return Math.hypot(...vector);
}
