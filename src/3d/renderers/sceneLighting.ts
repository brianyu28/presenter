import type * as Three from "three";

import { ThreeScene } from "../objects/ThreeScene";
import { ThreeToneMapping } from "../objects/ThreeToneMapping";
import { ThreeModules } from "../types/ThreeModules";
import { colorToThreeHex } from "../utils/colorToThreeHex";
import { getMaterials, isMesh } from "../utils/isMesh";
import type { RenderableScene, SceneState } from "./renderedScenes";

/** The most detailed that shadows get, in pixels across the light's view */
const MAXIMUM_SHADOW_MAP_SIZE = 4096;
/** Meshes that are more see-through than this cast no shadow */
const MINIMUM_SHADOW_OPACITY = 0.5;

/** Where a light's shadows are drawn: a box in the light's own view, which faces `direction`. */
export interface ShadowView {
  readonly direction: Three.Vector3;
  /** Its x and y are across the light's view, and its z is the distance along its direction. */
  readonly box: Three.Box3;
}

/**
 * The lights and shadow floor, which every scene shares, since each scene is set up just before
 * it's drawn. A light that casts shadows has a large image of them, so there's only one of those.
 */
let sharedLights: {
  readonly ambient: Three.AmbientLight;
  readonly directional: Three.DirectionalLight;
  readonly floor: Three.Mesh<Three.PlaneGeometry, Three.ShadowMaterial>;
} | null = null;

/** Soft light from all around, for environment lighting, which belongs to the renderer it's for */
let environment: {
  readonly renderer: Three.WebGLRenderer;
  readonly target: Three.WebGLRenderTarget;
} | null = null;

/** Lights a scene with its lights, environment lighting, and shadows, just before it's drawn. */
export function lightScene(
  modules: ThreeModules,
  renderer: Three.WebGLRenderer,
  { pixelWidth, pixelHeight, sceneObject, state }: RenderableScene,
): void {
  const { THREE } = modules;
  const { scene } = state;
  sharedLights ??= createLights(THREE);
  const { ambient, directional, floor } = sharedLights;

  ambient.color.setHex(colorToThreeHex(sceneObject.ambientLightColor));
  ambient.intensity = sceneObject.ambientLightIntensity;
  directional.color.setHex(colorToThreeHex(sceneObject.directionalLightColor));
  directional.intensity = sceneObject.directionalLightIntensity;
  directional.position.set(
    sceneObject.directionalLightX,
    sceneObject.directionalLightY,
    sceneObject.directionalLightZ,
  );
  directional.target.position.set(0, 0, 0);
  directional.castShadow = false;
  floor.removeFromParent();
  // The light points at its target, which is only kept up to date when it's in the scene
  scene.add(ambient, directional, directional.target);

  scene.environment = null;
  if (sceneObject.environmentLightIntensity > 0) {
    scene.environment = getEnvironmentTexture(modules, renderer);
    scene.environmentIntensity = sceneObject.environmentLightIntensity;
  }

  renderer.shadowMap.enabled = sceneObject.shadows;
  if (sceneObject.shadows) {
    // Sharper for scenes that are drawn bigger, and never smaller, since it's slow to resize
    const mapSize = Math.min(
      MAXIMUM_SHADOW_MAP_SIZE,
      2 ** Math.ceil(Math.log2(Math.max(pixelWidth, pixelHeight) * 2)),
    );
    if (mapSize > directional.shadow.mapSize.x) {
      directional.shadow.mapSize.setScalar(mapSize);
    }
    addShadows(THREE, sceneObject, state, directional, floor);
  }
}

export function getToneMapping(
  THREE: typeof Three,
  toneMapping: ThreeToneMapping,
): Three.ToneMapping {
  switch (toneMapping) {
    case ThreeToneMapping.NEUTRAL:
      return THREE.NeutralToneMapping;
    case ThreeToneMapping.ACES:
      return THREE.ACESFilmicToneMapping;
    case ThreeToneMapping.AGX:
      return THREE.AgXToneMapping;
    default:
      return THREE.NoToneMapping;
  }
}

function createLights(THREE: typeof Three): NonNullable<typeof sharedLights> {
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial());
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.userData.isShadowFloor = true;
  return { ambient: new THREE.AmbientLight(), directional: new THREE.DirectionalLight(), floor };
}

function getEnvironmentTexture(
  { THREE, RoomEnvironment }: ThreeModules,
  renderer: Three.WebGLRenderer,
): Three.Texture {
  if (environment?.renderer !== renderer) {
    environment?.target.dispose();
    const generator = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    environment = { renderer, target: generator.fromScene(room, 0.04) };
    room.dispose();
    generator.dispose();
  }
  return environment.target.texture;
}

/**
 * Makes the directional light cast shadows from the scene's meshes, onto them and the floor. The
 * light's view is fitted around the scene, so that its shadows are as sharp as they can be.
 */
function addShadows(
  THREE: typeof Three,
  sceneObject: ThreeScene,
  state: SceneState,
  light: Three.DirectionalLight,
  floor: Three.Mesh<Three.PlaneGeometry, Three.ShadowMaterial>,
): void {
  const { scene } = state;
  scene.traverse((child) => {
    if (isMesh(child)) {
      child.castShadow = castsShadow(child);
      child.receiveShadow = true;
    }
  });

  scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(scene);
  const direction = light.position.clone().normalize();
  if (bounds.isEmpty() || direction.lengthSq() === 0) {
    return;
  }
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 0.001);

  const { shadowFloorY } = sceneObject;
  if (shadowFloorY !== null) {
    floor.material.opacity = sceneObject.shadowFloorOpacity;
    floor.scale.setScalar(radius * 8);
    floor.position.set(center.x, shadowFloorY, center.z);
    scene.add(floor);
  }

  // The light shines along its direction, from just past everything that it lights
  const box = fitShadowView(THREE, state, light, direction, bounds, shadowFloorY, radius * 4);
  const size = box.getSize(new THREE.Vector3());
  const distance = box.max.z + size.length() * 0.1;
  light.position.copy(direction).multiplyScalar(distance);
  light.target.position.copy(direction).multiplyScalar(distance - 1);
  light.castShadow = true;
  const camera = light.shadow.camera;
  camera.left = box.min.x;
  camera.right = box.max.x;
  camera.bottom = box.min.y;
  camera.top = box.max.y;
  camera.near = 0;
  camera.far = distance - box.min.z;
  camera.updateProjectionMatrix();
  light.shadow.bias = -0.0005;
  light.shadow.normalBias = Math.max(size.x, size.y) * 0.002;
  light.shadow.radius = 3;
}

/**
 * Returns where the light's shadows are drawn, around everything in the scene and where it casts
 * shadows on the floor. It only grows as objects move, since shadow edges shimmer when it changes,
 * which shows in videos.
 */
function fitShadowView(
  THREE: typeof Three,
  state: SceneState,
  light: Three.DirectionalLight,
  direction: Three.Vector3,
  bounds: Three.Box3,
  floorY: number | null,
  floorReach: number,
): Three.Box3 {
  // The light's view turns like a camera that's looking along its direction
  const toLightView = new THREE.Matrix4()
    .lookAt(direction, new THREE.Vector3(), light.shadow.camera.up)
    .transpose();
  const needed = new THREE.Box3();
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        const point = new THREE.Vector3(x, y, z).applyMatrix4(toLightView);
        needed.expandByPoint(point);
        // A shadow on the floor is farther along the light's direction than what casts it
        if (floorY !== null && direction.y > 0 && y > floorY) {
          point.z -= Math.min((y - floorY) / direction.y, floorReach);
          needed.expandByPoint(point);
        }
      }
    }
  }

  const previous = state.shadowView?.direction.equals(direction) ? state.shadowView : null;
  if (previous?.box.containsBox(needed)) {
    return previous.box;
  }
  const box = previous === null ? needed : previous.box.clone().union(needed);
  // Room to move, so that it doesn't grow again with every small movement
  box.expandByScalar(Math.max(box.getSize(new THREE.Vector3()).length() * 0.1, 0.001));
  state.shadowView = { direction, box };
  return box;
}

/**
 * Whether a mesh casts a shadow. Wireframes and meshes that are mostly see-through don't, and
 * neither do meshes that are marked not to, like pictures of slide objects.
 */
function castsShadow(mesh: Three.Mesh): boolean {
  return (
    mesh.userData.castsNoShadow !== true &&
    getMaterials(mesh).some(
      (material) =>
        (material as Three.MeshStandardMaterial).wireframe !== true &&
        (!material.transparent || material.opacity >= MINIMUM_SHADOW_OPACITY),
    )
  );
}
