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
import { colorToThreeHex } from "./colorToThreeHex";
import { createMeshResourceCache } from "./createMeshResourceCache";
import { degreesToRadians } from "./degreesToRadians";
import { disposeWhenCollected } from "./disposeWhenCollected";
import { getMaterials } from "./isMesh";
import { disposeModelCopy, ModelCopy, updateModelCopy } from "./modelCopies";

const getGeometry = createMeshResourceCache<Three.BufferGeometry>();
const getTexture = createMeshResourceCache<Three.CanvasTexture<HTMLCanvasElement>>();

/**
 * What's kept for a mesh from one frame to the next and changed to match it, since making it again
 * for every frame is slow, especially for models.
 */
interface DrawnMesh {
  /** The mesh for a box, sphere, or presenter group, whose material is its own */
  shape: Three.Mesh | null;
  /** The copy for a model */
  model: ModelCopy | null;
}

const drawnByMesh = new WeakMap<ThreeMesh, DrawnMesh>();

/** Returns the object for a mesh as it was last drawn, if it has been. */
export function getDrawnObject3D(mesh: ThreeMesh): Three.Object3D | null {
  const drawn = drawnByMesh.get(mesh);
  return drawn?.model?.root ?? drawn?.shape ?? null;
}

function getDrawnMesh(originalMesh: ThreeMesh): DrawnMesh {
  let drawn = drawnByMesh.get(originalMesh);
  if (drawn === undefined) {
    const newDrawn: DrawnMesh = { shape: null, model: null };
    drawnByMesh.set(originalMesh, newDrawn);
    disposeWhenCollected(originalMesh, {
      dispose: () => {
        if (newDrawn.shape !== null) {
          disposeShapeMaterials(newDrawn.shape);
        }
        if (newDrawn.model !== null) {
          disposeModelCopy(newDrawn.model);
        }
      },
    });
    drawn = newDrawn;
  }
  return drawn;
}

/**
 * Returns the mesh for a box, sphere, or presenter group, which is made again if it had a
 * different kind of material.
 */
function getShape<TMaterial extends Three.Material>(
  THREE: typeof Three,
  originalMesh: ThreeMesh,
  geometry: Three.BufferGeometry,
  Material: new () => TMaterial,
): Three.Mesh<Three.BufferGeometry, TMaterial> {
  const drawn = getDrawnMesh(originalMesh);
  if (drawn.shape === null || !(drawn.shape.material instanceof Material)) {
    if (drawn.shape !== null) {
      disposeShapeMaterials(drawn.shape);
    }
    drawn.shape = new THREE.Mesh(geometry, new Material());
  }
  drawn.shape.geometry = geometry;
  return drawn.shape as Three.Mesh<Three.BufferGeometry, TMaterial>;
}

/** Disposes of a shape's material. Its geometry and texture are cached, and disposed of there. */
function disposeShapeMaterials(shape: Three.Mesh): void {
  for (const material of getMaterials(shape)) {
    material.dispose();
  }
}

/** Returns the object for a mesh in a scene, changed to match how the mesh is now. */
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
        THREE,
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
  return updateMesh(THREE, originalMesh, geometry, box);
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
  return updateMesh(THREE, originalMesh, geometry, sphere);
}

/** Returns the mesh for a box or sphere, with its geometry and material changed to match. */
function updateMesh(
  THREE: typeof Three,
  originalMesh: ThreeMesh,
  geometry: Three.BufferGeometry,
  mesh: ThreeMesh,
): Three.Mesh {
  const object = getShape(THREE, originalMesh, geometry, THREE.MeshStandardMaterial);
  const { material } = object;
  const opacity = mesh.opacity * getAlphaForColor(mesh.color);
  material.color.setHex(colorToThreeHex(mesh.color));
  material.opacity = opacity;
  material.wireframe = mesh.wireframe;
  setTransparent(material, opacity < 1);
  return object;
}

/** Changes whether a material is transparent, which needs its shader to be made again. */
function setTransparent(material: Three.Material, isTransparent: boolean): void {
  if (material.transparent !== isTransparent) {
    material.transparent = isTransparent;
    material.needsUpdate = true;
  }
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

  const object = getShape(THREE, originalMesh, geometry, THREE.MeshBasicMaterial);
  // A flat picture of slide objects would cast a solid rectangle, whatever is see-through in it
  object.userData.castsNoShadow = true;
  const { material } = object;
  material.color.setHex(colorToThreeHex(group.color));
  material.opacity = group.opacity * getAlphaForColor(group.color);
  material.wireframe = group.wireframe;
  setTransparent(material, true);
  // The shader depends on the texture and which sides are drawn, so it's made again when they change
  const side = group.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  if (material.map !== texture || material.side !== side) {
    material.map = texture;
    material.side = side;
    material.needsUpdate = true;
  }
  return object;
}

function createModel(
  THREE: typeof Three,
  cloneModel: ThreeModules["cloneModel"],
  model: ThreeModel,
  originalModel: ThreeModel,
  getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined,
): Three.Object3D | null {
  const drawn = getDrawnMesh(originalModel);
  const copy = updateModelCopy(
    THREE,
    cloneModel,
    drawn.model,
    model,
    originalModel,
    getCurrentObject,
  );
  if (drawn.model !== null && drawn.model !== copy) {
    disposeModelCopy(drawn.model);
  }
  drawn.model = copy;
  return copy?.root ?? null;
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
