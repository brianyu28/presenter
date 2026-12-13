import type * as Three from "three";

import {
  BrowserCanvasObjectRenderer,
  BrowserCanvasObjectRendererArgs,
} from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { CanvasContextType } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { Color } from "../../types/Color";
import { Position } from "../../types/Position";
import { Presentation } from "../../types/Presentation";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getAlphaForColor } from "../../utils/color/getAlphaForColor";
import { getBoundingBox } from "../../utils/layout/getBoundingBox";
import { ThreeBox } from "../objects/ThreeBox";
import { ThreeCameraType } from "../objects/ThreeCameraType";
import { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeModel } from "../objects/ThreeModel";
import { ThreeModelMaterial } from "../objects/ThreeModelMaterial";
import { ThreeModelNode } from "../objects/ThreeModelNode";
import { ThreeModelTarget } from "../objects/ThreeModelTarget";
import { ThreeObjectType } from "../objects/ThreeObjectType";
import { ThreePresenterGroup } from "../objects/ThreePresenterGroup";
import { ThreeScene } from "../objects/ThreeScene";
import { ThreeSphere } from "../objects/ThreeSphere";
import { GLTFLoaderLike, ThreeModules } from "../types/ThreeModules";
import { colorToThreeHex } from "../utils/colorToThreeHex";
import { loadThreeModules } from "../utils/loadThreeModules";
import { getLoadedModelScene, preloadThreeModels } from "../utils/modelCache";
import {
  collectObjectPaths,
  getPresenterId,
  modelTargetToString,
  objectPathMatches,
} from "../utils/modelPaths";

/** A scene that's ready to draw with WebGL. */
interface RenderableScene {
  readonly scene: Three.Scene;
  readonly camera: Three.Camera;
  readonly clearColor: number;
  readonly clearAlpha: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Draws every scene, since browsers only allow a limited number of WebGL contexts. Each scene is
 * copied to the slide's canvas right after it's drawn.
 */
let sharedRenderer: Three.WebGLRenderer | null = null;

/** The most recent state of each scene, so that it can be drawn again when captured. */
const latestSceneByObject = new WeakMap<SlideObject, RenderableScene>();
const loggedTargetWarningKeys = new Set<string>();
const loggedMissingModels = new Set<string>();

export async function getThreeObjectRenderers(
  presentation: Presentation,
): Promise<Record<string, BrowserCanvasObjectRenderer<SlideObject>>> {
  const modules = await loadThreeModules();
  const loader: GLTFLoaderLike = new modules.GLTFLoader();
  await preloadThreeModels(loader, presentation);

  return {
    [ThreeObjectType.SCENE]: createRenderThreeScene(
      modules,
    ) as BrowserCanvasObjectRenderer<SlideObject>,
  };
}

/** Returns a canvas with the most recently rendered state of a scene, at the scene's own size. */
export function getRenderedThreeSceneCanvas(scene: ThreeScene): HTMLCanvasElement | null {
  const renderableScene = latestSceneByObject.get(scene);
  if (sharedRenderer === null || renderableScene === undefined) {
    return null;
  }

  const canvas = document.createElement("canvas");
  canvas.width = renderableScene.width;
  canvas.height = renderableScene.height;
  canvas.getContext("2d")?.drawImage(drawScene(sharedRenderer, renderableScene), 0, 0);
  disposeRendererOwnedResources(renderableScene.scene);
  return canvas;
}

function createRenderThreeScene({
  THREE,
  cloneModel,
}: ThreeModules): BrowserCanvasObjectRenderer<ThreeScene> {
  return (args) => {
    const { ctx, object: sceneObject, opacity, originalObject, getCurrentObject } = args;

    if (ctx.type !== CanvasContextType.Browser) {
      return;
    }

    const targetOpacity = opacity * sceneObject.opacity;
    if (targetOpacity === 0 || sceneObject.width <= 0 || sceneObject.height <= 0) {
      return;
    }

    const scene = new THREE.Scene();
    addLights(THREE, scene, sceneObject);

    const originalScene =
      originalObject.objectType === ThreeObjectType.SCENE
        ? (originalObject as ThreeScene)
        : sceneObject;

    for (const originalMesh of originalScene.meshes) {
      const currentMesh = getCurrentObject(originalMesh) as ThreeMesh | undefined;
      if (currentMesh === undefined || currentMesh.opacity === 0) {
        continue;
      }
      const object3d = createObject3D(THREE, cloneModel, currentMesh, originalMesh, args);
      if (object3d !== null) {
        applyMeshTransform(object3d, currentMesh);
        scene.add(object3d);
      }
    }

    const { backgroundColor } = sceneObject;
    const renderableScene: RenderableScene = {
      scene,
      camera: createCamera(THREE, sceneObject),
      clearColor: backgroundColor === null ? 0x000000 : colorToThreeHex(backgroundColor),
      clearAlpha: backgroundColor === null ? 0 : getAlphaForColor(backgroundColor),
      width: sceneObject.width,
      height: sceneObject.height,
    };

    sharedRenderer ??= new THREE.WebGLRenderer({ alpha: true, antialias: true });
    const sceneCanvas = drawScene(sharedRenderer, renderableScene);

    const boundingBox = getBoundingBox(
      Position({ x: sceneObject.x, y: sceneObject.y }),
      sceneObject.anchor,
      Size({ width: sceneObject.width, height: sceneObject.height }),
    );

    ctx.context.save();
    ctx.context.globalAlpha = targetOpacity;
    ctx.context.drawImage(
      sceneCanvas,
      boundingBox.origin.x,
      boundingBox.origin.y,
      boundingBox.size.width,
      boundingBox.size.height,
    );
    ctx.context.restore();

    // Dispose of the previous frame only once this one is drawn, so that shaders they have in
    // common don't need to be compiled again
    const previousScene = latestSceneByObject.get(originalScene);
    latestSceneByObject.set(originalScene, renderableScene);
    if (previousScene !== undefined) {
      disposeRendererOwnedResources(previousScene.scene);
    }
  };
}

function drawScene(
  renderer: Three.WebGLRenderer,
  { scene, camera, clearColor, clearAlpha, width, height }: RenderableScene,
): HTMLCanvasElement {
  // Resizing reallocates the renderer's buffers, so only do it when needed
  const canvas = renderer.domElement;
  if (canvas.width !== Math.floor(width) || canvas.height !== Math.floor(height)) {
    renderer.setSize(width, height, false);
  }
  renderer.setClearColor(clearColor, clearAlpha);
  renderer.render(scene, camera);
  return canvas;
}

function createCamera(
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

function addLights(THREE: typeof Three, scene: Three.Scene, sceneObject: ThreeScene): void {
  const ambient = new THREE.AmbientLight(
    colorToThreeHex(sceneObject.ambientLightColor),
    sceneObject.ambientLightIntensity,
  );
  scene.add(ambient);

  const directional = new THREE.DirectionalLight(
    colorToThreeHex(sceneObject.directionalLightColor),
    sceneObject.directionalLightIntensity,
  );
  directional.position.set(
    sceneObject.directionalLightX,
    sceneObject.directionalLightY,
    sceneObject.directionalLightZ,
  );
  scene.add(directional);
}

function createObject3D(
  THREE: typeof Three,
  cloneModel: ThreeModules["cloneModel"],
  mesh: ThreeMesh,
  originalMesh: ThreeMesh,
  renderArgs: BrowserCanvasObjectRendererArgs<ThreeScene>,
): Three.Object3D | null {
  switch (mesh.objectType) {
    case ThreeObjectType.BOX:
      return createBox(THREE, mesh as ThreeBox);
    case ThreeObjectType.SPHERE:
      return createSphere(THREE, mesh as ThreeSphere);
    case ThreeObjectType.MODEL:
      return createModel(
        cloneModel,
        mesh as ThreeModel,
        originalMesh as ThreeModel,
        renderArgs.getCurrentObject,
      );
    case ThreeObjectType.PRESENTER_GROUP:
      return createPresenterGroup(THREE, mesh as ThreePresenterGroup, renderArgs);
    default:
      return null;
  }
}

function createBox(THREE: typeof Three, box: ThreeBox): Three.Mesh {
  const geometry = new THREE.BoxGeometry(box.width, box.height, box.depth);
  markRendererOwnedResource(geometry);

  return new THREE.Mesh(geometry, createMaterial(THREE, box));
}

function createSphere(THREE: typeof Three, sphere: ThreeSphere): Three.Mesh {
  const geometry = new THREE.SphereGeometry(
    sphere.radius,
    sphere.widthSegments,
    sphere.heightSegments,
  );
  markRendererOwnedResource(geometry);

  return new THREE.Mesh(geometry, createMaterial(THREE, sphere));
}

function createPresenterGroup(
  THREE: typeof Three,
  group: ThreePresenterGroup,
  renderArgs: BrowserCanvasObjectRendererArgs<ThreeScene>,
): Three.Mesh | null {
  const textureWidth = group.textureWidth ?? renderArgs.slideSize.width;
  const textureHeight = group.textureHeight ?? renderArgs.slideSize.height;

  if (group.width <= 0 || group.height <= 0 || textureWidth <= 0 || textureHeight <= 0) {
    return null;
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(textureWidth);
  canvas.height = Math.ceil(textureHeight);

  const context = canvas.getContext("2d");
  if (context === null) {
    return null;
  }

  context.clearRect(0, 0, canvas.width, canvas.height);
  const textureContext = {
    type: CanvasContextType.Browser,
    context,
  } as const;

  for (const object of group.objects) {
    renderArgs.renderObject(object, 1, textureContext);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  markRendererOwnedResource(texture);

  const geometry = new THREE.PlaneGeometry(group.width, group.height);
  markRendererOwnedResource(geometry);

  const material = new THREE.MeshBasicMaterial({
    color: colorToThreeHex(group.color),
    map: texture,
    opacity: group.opacity * getAlphaForColor(group.color),
    side: group.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    transparent: true,
    wireframe: group.wireframe,
  });
  markRendererOwnedResource(material);

  return new THREE.Mesh(geometry, material);
}

function createModel(
  cloneModel: ThreeModules["cloneModel"],
  model: ThreeModel,
  originalModel: ThreeModel,
  getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined,
): Three.Object3D | null {
  if (model.src === "") {
    return null;
  }

  const modelScene = getLoadedModelScene(model.src);
  if (modelScene === null) {
    if (!loggedMissingModels.has(model.src)) {
      loggedMissingModels.add(model.src);
      console.warn(`3D model was not preloaded: ${model.src}`);
    }
    return null;
  }

  const clonedScene = cloneModel(modelScene);
  applyModelMaterialOverrides(clonedScene, model);
  applyModelMaterialTargetOverrides(clonedScene, model, originalModel, getCurrentObject);
  applyModelNodeOverrides(clonedScene, model, originalModel, getCurrentObject);
  return clonedScene;
}

function createMaterial(THREE: typeof Three, mesh: ThreeMesh): Three.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: colorToThreeHex(mesh.color),
    opacity: mesh.opacity * getAlphaForColor(mesh.color),
    transparent: mesh.opacity < 1 || getAlphaForColor(mesh.color) < 1,
    wireframe: mesh.wireframe,
  });
  markRendererOwnedResource(material);
  return material;
}

function applyModelMaterialOverrides(object: Three.Object3D, model: ThreeModel): void {
  if (!hasMaterialOverrides(model)) {
    return;
  }

  object.traverse((child) => {
    if (!isMesh(child)) {
      return;
    }
    updateMeshMaterials(child, model, () => true);
  });
}

function applyModelMaterialTargetOverrides(
  object: Three.Object3D,
  model: ThreeModel,
  originalModel: ThreeModel,
  getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined,
): void {
  for (const originalMaterial of originalModel.materials) {
    const material = getCurrentObject(originalMaterial) ?? originalMaterial;
    if (!hasMaterialOverrides(material)) {
      continue;
    }

    let matchCount = 0;
    object.traverse((child) => {
      if (!isMesh(child)) {
        return;
      }

      updateMeshMaterials(child, material, (meshMaterial) => {
        const isMatch = materialMatchesTarget(meshMaterial, material);
        if (isMatch) {
          matchCount++;
        }
        return isMatch;
      });
    });
    warnForTargetMatchCount(model.src, "material", material, matchCount);
  }
}

function applyModelNodeOverrides(
  object: Three.Object3D,
  model: ThreeModel,
  originalModel: ThreeModel,
  getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined,
): void {
  const objectPaths = collectObjectPaths(object);
  for (const originalNode of originalModel.nodes) {
    const node = getCurrentObject(originalNode) ?? originalNode;
    const matches = objectPaths.filter((objectPath) => nodeMatchesTarget(objectPath, node));
    warnForTargetMatchCount(model.src, "node", node, matches.length);

    for (const match of matches) {
      applyNodeTransform(match.object, node);
      if (hasMaterialOverrides(node)) {
        applyNodeMaterialOverrides(match.object, node);
      }
    }
  }
}

function applyNodeTransform(object: Three.Object3D, node: ThreeModelNode): void {
  object.position.set(
    object.position.x + node.x,
    object.position.y + node.y,
    object.position.z + node.z,
  );
  object.rotation.set(
    object.rotation.x + degreesToRadians(node.rotationX),
    object.rotation.y + degreesToRadians(node.rotationY),
    object.rotation.z + degreesToRadians(node.rotationZ),
  );
  object.scale.set(
    object.scale.x * node.scale * node.scaleX,
    object.scale.y * node.scale * node.scaleY,
    object.scale.z * node.scale * node.scaleZ,
  );
}

function applyNodeMaterialOverrides(object: Three.Object3D, node: ThreeModelNode): void {
  object.traverse((child) => {
    if (isMesh(child)) {
      updateMeshMaterials(child, node, () => true);
    }
  });
}

function nodeMatchesTarget(
  objectPath: { readonly object: Three.Object3D; readonly path: readonly string[] },
  target: ThreeModelNode,
): boolean {
  if (target.path !== null) {
    return objectPathMatches(objectPath.path, target.path);
  }
  if (target.presenterId !== null) {
    return getPresenterId(objectPath.object) === target.presenterId;
  }
  if (target.name !== null) {
    return objectPath.object.name === target.name;
  }
  return false;
}

function materialMatchesTarget(material: Three.Material, target: ThreeModelMaterial): boolean {
  if (target.presenterId !== null) {
    return getPresenterId(material) === target.presenterId;
  }
  if (target.name !== null) {
    return material.name === target.name;
  }
  return false;
}

function warnForTargetMatchCount(
  src: string,
  targetType: "material" | "node",
  target: ThreeModelTarget | Omit<ThreeModelTarget, "path">,
  matchCount: number,
): void {
  if (matchCount === 1 || (targetType === "material" && matchCount > 1)) {
    return;
  }

  const targetDescription = modelTargetToString(target);
  const key = `${src}:${targetType}:${targetDescription}:${matchCount}`;
  if (loggedTargetWarningKeys.has(key)) {
    return;
  }

  loggedTargetWarningKeys.add(key);
  const message =
    matchCount === 0
      ? `ThreeModel ${src} did not find ${targetType} target ${targetDescription}.`
      : `ThreeModel ${src} found ${matchCount} ${targetType} targets for ${targetDescription}. Use a path or presenterId to make the target unique.`;
  console.warn(message);
}

function updateMeshMaterials(
  mesh: Three.Mesh,
  state: MaterialOverrideState,
  predicate: (material: Three.Material) => boolean,
): void {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  let didUpdate = false;
  const updatedMaterials = materials.map((material) => {
    if (!predicate(material)) {
      return material;
    }
    didUpdate = true;
    const updatedMaterial = getWritableMaterial(material);
    applyMaterialOverride(updatedMaterial, state);
    return updatedMaterial;
  });

  if (!didUpdate) {
    return;
  }

  if (Array.isArray(mesh.material)) {
    mesh.material = updatedMaterials;
  } else {
    const updatedMaterial = updatedMaterials[0];
    if (updatedMaterial !== undefined) {
      mesh.material = updatedMaterial;
    }
  }
}

function getWritableMaterial(material: Three.Material): CustomizableMaterial {
  if (isRendererOwnedResource(material)) {
    return material as CustomizableMaterial;
  }

  const updatedMaterial = material.clone() as CustomizableMaterial;
  markRendererOwnedResource(updatedMaterial);
  return updatedMaterial;
}

function applyMaterialOverride(material: CustomizableMaterial, state: MaterialOverrideState): void {
  if (state.materialColor !== null && material.color !== undefined) {
    material.color.setHex(colorToThreeHex(state.materialColor));
  }

  const targetOpacity =
    material.opacity *
    state.opacity *
    (state.materialColor !== null ? getAlphaForColor(state.materialColor) : 1);
  if (targetOpacity !== material.opacity) {
    material.opacity = targetOpacity;
    material.transparent = true;
  }

  if (state.wireframe) {
    material.wireframe = true;
  }
}

function hasMaterialOverrides(state: MaterialOverrideState): boolean {
  return state.materialColor !== null || state.opacity !== 1 || state.wireframe;
}

function applyMeshTransform(object: Three.Object3D, mesh: ThreeMesh): void {
  object.position.set(mesh.x, mesh.y, mesh.z);
  object.rotation.set(
    degreesToRadians(mesh.rotationX),
    degreesToRadians(mesh.rotationY),
    degreesToRadians(mesh.rotationZ),
  );
  object.scale.set(mesh.scale * mesh.scaleX, mesh.scale * mesh.scaleY, mesh.scale * mesh.scaleZ);
}

function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function disposeRendererOwnedResources(object: Three.Object3D): void {
  object.traverse((child) => {
    if (!isMesh(child)) {
      return;
    }

    // Skeletons are never shared between clones of a model
    if (isSkinnedMesh(child)) {
      child.skeleton.dispose();
    }

    if (isRendererOwnedResource(child.geometry)) {
      child.geometry.dispose();
    }

    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      disposeMaterialTextures(material);
      if (isRendererOwnedResource(material)) {
        material.dispose();
      }
    }
  });
}

function isMesh(object: Three.Object3D): object is Three.Mesh {
  return "isMesh" in object && object.isMesh === true;
}

function isSkinnedMesh(object: Three.Object3D): object is Three.SkinnedMesh {
  return "isSkinnedMesh" in object && object.isSkinnedMesh === true;
}

interface MaterialOverrideState {
  readonly opacity: number;
  readonly materialColor: Color | null;
  readonly wireframe: boolean;
}

interface CustomizableMaterial extends Three.Material {
  color?: Three.Color;
  map?: Three.Texture | null;
  wireframe?: boolean;
}

function disposeMaterialTextures(material: Three.Material): void {
  const maybeTexturedMaterial = material as CustomizableMaterial;
  if (
    maybeTexturedMaterial.map !== undefined &&
    maybeTexturedMaterial.map !== null &&
    isRendererOwnedResource(maybeTexturedMaterial.map)
  ) {
    maybeTexturedMaterial.map.dispose();
  }
}

function markRendererOwnedResource(resource: { userData: Record<string, unknown> }): void {
  resource.userData.presenterRendererOwned = true;
}

function isRendererOwnedResource(resource: { userData?: Record<string, unknown> }): boolean {
  return resource.userData?.presenterRendererOwned === true;
}
