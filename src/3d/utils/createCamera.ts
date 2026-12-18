import type * as Three from "three";

import { ThreeCameraType } from "../objects/ThreeCameraType";
import { ThreeScene } from "../objects/ThreeScene";
import { degreesToRadians } from "./degreesToRadians";

export function createCamera(
  THREE: typeof Three,
  sceneObject: ThreeScene,
): Three.PerspectiveCamera | Three.OrthographicCamera {
  const camera =
    sceneObject.cameraType === ThreeCameraType.PERSPECTIVE
      ? new THREE.PerspectiveCamera(
          sceneObject.cameraFov,
          sceneObject.width / sceneObject.height,
          sceneObject.cameraNear,
          sceneObject.cameraFar,
        )
      : createOrthographicCamera(THREE, sceneObject);

  camera.position.set(sceneObject.cameraX, sceneObject.cameraY, sceneObject.cameraZ);
  camera.lookAt(sceneObject.targetX, sceneObject.targetY, sceneObject.targetZ);
  // Drawing updates where the camera is looking from, but a scene can be measured or picked from
  // without being drawn, like after a thumbnail draws it differently and it's set up again
  camera.updateMatrixWorld();
  return camera;
}

function createOrthographicCamera(
  THREE: typeof Three,
  sceneObject: ThreeScene,
): Three.OrthographicCamera {
  const height = getOrthographicHeight(sceneObject);
  const width = height * (sceneObject.width / sceneObject.height);
  return new THREE.OrthographicCamera(
    -width / 2,
    width / 2,
    height / 2,
    -height / 2,
    sceneObject.cameraNear,
    sceneObject.cameraFar,
  );
}

function getOrthographicHeight(sceneObject: ThreeScene): number {
  if (sceneObject.cameraOrthographicHeight !== null && sceneObject.cameraOrthographicHeight > 0) {
    return sceneObject.cameraOrthographicHeight;
  }

  const cameraDistance = Math.hypot(
    sceneObject.cameraX - sceneObject.targetX,
    sceneObject.cameraY - sceneObject.targetY,
    sceneObject.cameraZ - sceneObject.targetZ,
  );

  if (cameraDistance === 0) {
    return sceneObject.height;
  }

  return 2 * cameraDistance * Math.tan(degreesToRadians(sceneObject.cameraFov) / 2);
}
