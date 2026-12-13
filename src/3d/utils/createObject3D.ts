import type * as Three from "three";

import { BrowserCanvasObjectRendererArgs } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { CanvasContextType } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { resetCanvas } from "../../renderer/browser-canvas/utils/resetCanvas";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getAlphaForColor } from "../../utils/color/getAlphaForColor";
import { ThreeBox } from "../objects/ThreeBox";
import { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeModel } from "../objects/ThreeModel";
import { ThreeObjectType } from "../objects/ThreeObjectType";
import { ThreePresenterGroup } from "../objects/ThreePresenterGroup";
import { ThreeScene } from "../objects/ThreeScene";
import { ThreeSphere } from "../objects/ThreeSphere";
import { ThreeModules } from "../types/ThreeModules";
import { applyModelOverrides } from "./applyModelOverrides";
import { colorToThreeHex } from "./colorToThreeHex";
import { createMeshResourceCache } from "./createMeshResourceCache";
import { degreesToRadians } from "./degreesToRadians";
import { getLoadedModelScene } from "./modelCache";
import { markRendererOwnedResource } from "./rendererOwnedResources";

const getGeometry = createMeshResourceCache<Three.BufferGeometry>();
const getTexture = createMeshResourceCache<Three.CanvasTexture<HTMLCanvasElement>>();

const loggedMissingModels = new Set<string>();

export function createObject3D(
  THREE: typeof Three,
  cloneModel: ThreeModules["cloneModel"],
  mesh: ThreeMesh,
  originalMesh: ThreeMesh,
  renderArgs: BrowserCanvasObjectRendererArgs<ThreeScene>,
): Three.Object3D | null {
  switch (mesh.objectType) {
    case ThreeObjectType.BOX:
      return createBox(THREE, mesh as ThreeBox, originalMesh);
    case ThreeObjectType.SPHERE:
      return createSphere(THREE, mesh as ThreeSphere, originalMesh);
    case ThreeObjectType.MODEL:
      return createModel(
        cloneModel,
        mesh as ThreeModel,
        originalMesh as ThreeModel,
        renderArgs.getCurrentObject,
      );
    case ThreeObjectType.PRESENTER_GROUP:
      return createPresenterGroup(THREE, mesh as ThreePresenterGroup, originalMesh, renderArgs);
    default:
      return null;
  }
}

function createBox(THREE: typeof Three, box: ThreeBox, originalMesh: ThreeMesh): Three.Mesh {
  const { width, height, depth } = box;
  const geometry = getGeometry(
    originalMesh,
    [width, height, depth],
    () => new THREE.BoxGeometry(width, height, depth),
  );
  return new THREE.Mesh(geometry, createMaterial(THREE, box));
}

function createSphere(
  THREE: typeof Three,
  sphere: ThreeSphere,
  originalMesh: ThreeMesh,
): Three.Mesh {
  const { radius, widthSegments, heightSegments } = sphere;
  const geometry = getGeometry(
    originalMesh,
    [radius, widthSegments, heightSegments],
    () => new THREE.SphereGeometry(radius, widthSegments, heightSegments),
  );
  return new THREE.Mesh(geometry, createMaterial(THREE, sphere));
}

function createPresenterGroup(
  THREE: typeof Three,
  group: ThreePresenterGroup,
  originalMesh: ThreeMesh,
  renderArgs: BrowserCanvasObjectRendererArgs<ThreeScene>,
): Three.Mesh | null {
  const textureWidth = group.textureWidth ?? renderArgs.slideSize.width;
  const textureHeight = group.textureHeight ?? renderArgs.slideSize.height;

  if (group.width <= 0 || group.height <= 0 || textureWidth <= 0 || textureHeight <= 0) {
    return null;
  }

  const size = Size({ width: Math.ceil(textureWidth), height: Math.ceil(textureHeight) });
  const texture = getTexture(originalMesh, [size.width, size.height], () => {
    const texture = new THREE.CanvasTexture(document.createElement("canvas"));
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  });

  const canvas = texture.image;
  resetCanvas(canvas, size);
  const context = canvas.getContext("2d");
  if (context === null) {
    return null;
  }

  const { ctx } = renderArgs;
  const textureContext = {
    type: CanvasContextType.Browser,
    context,
    layerBudget: ctx.type === CanvasContextType.Browser ? ctx.layerBudget : undefined,
  } as const;

  for (const object of group.objects) {
    renderArgs.renderObject(object, 1, textureContext);
  }

  texture.needsUpdate = true;

  const geometry = getGeometry(
    originalMesh,
    [group.width, group.height],
    () => new THREE.PlaneGeometry(group.width, group.height),
  );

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
  applyModelOverrides(clonedScene, model, originalModel, getCurrentObject);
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

export function applyMeshTransform(object: Three.Object3D, mesh: ThreeMesh): void {
  object.position.set(mesh.x, mesh.y, mesh.z);
  object.rotation.set(
    degreesToRadians(mesh.rotationX),
    degreesToRadians(mesh.rotationY),
    degreesToRadians(mesh.rotationZ),
  );
  object.scale.set(mesh.scale * mesh.scaleX, mesh.scale * mesh.scaleY, mesh.scale * mesh.scaleZ);
}
