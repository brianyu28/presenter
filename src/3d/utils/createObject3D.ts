import type * as Three from "three";

import { BrowserCanvasObjectRendererArgs } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { CanvasContextType } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { resetCanvas } from "../../renderer/browser-canvas/utils/resetCanvas";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getAlphaForColor } from "../../utils/color/getAlphaForColor";
import { BOX_FRONT_DENSITY, ThreeBox } from "../objects/ThreeBox";
import { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeModel } from "../objects/ThreeModel";
import { ThreeObjectType } from "../objects/ThreeObjectType";
import { ThreePresenterGroup } from "../objects/ThreePresenterGroup";
import { ThreeScene } from "../objects/ThreeScene";
import { ThreeSphere } from "../objects/ThreeSphere";
import { ThreeModules } from "../types/ThreeModules";
import { colorToThreeHex } from "./colorToThreeHex";
import { degreesToRadians } from "./degreesToRadians";
import { disposeWhenCollected } from "./disposeWhenCollected";
import { getMaterials } from "./isMesh";
import { disposeModelCopy, ModelCopy, updateModelCopy } from "./modelCopies";

/** How many segments each rounded edge of a box has. */
const ROUNDED_BOX_SEGMENTS = 4;

/** Something that's slow to make for a mesh, which is only made again if its dimensions change. */
class SizedResource<T extends { dispose(): void }> {
  private dimensions: readonly number[] = [];
  private resource: T | null = null;

  get(dimensions: readonly number[], create: () => T): T {
    if (
      this.resource === null ||
      !dimensions.every((value, index) => value === this.dimensions[index])
    ) {
      this.dispose();
      this.resource = create();
      this.dimensions = dimensions;
    }
    return this.resource;
  }

  dispose(): void {
    this.resource?.dispose();
    this.resource = null;
  }
}

/**
 * What's kept for a mesh from one frame to the next and changed to match it, since making it again
 * for every frame is slow, especially for models.
 */
class DrawnMesh {
  readonly geometry = new SizedResource<Three.BufferGeometry>();
  readonly frontGeometry = new SizedResource<Three.PlaneGeometry>();
  readonly texture = new SizedResource<Three.CanvasTexture<HTMLCanvasElement>>();
  /** The mesh for a box, sphere, or presenter group, whose material is its own */
  shape: Three.Mesh | null = null;
  /** The flat mesh in front of a box that its front objects are drawn on */
  front: Three.Mesh<Three.PlaneGeometry, Three.MeshBasicMaterial> | null = null;
  /** The copy for a model */
  model: ModelCopy | null = null;

  dispose(): void {
    this.geometry.dispose();
    this.frontGeometry.dispose();
    this.texture.dispose();
    for (const shape of [this.shape, this.front]) {
      if (shape !== null) {
        disposeShapeMaterials(shape);
      }
    }
    if (this.model !== null) {
      disposeModelCopy(this.model);
    }
    this.shape = this.front = this.model = null;
  }
}

const drawnByMesh = new WeakMap<ThreeMesh, DrawnMesh>();

/** Returns the object for a mesh as it was last drawn, if it has been. */
export function getDrawnObject3D(mesh: ThreeMesh): Three.Object3D | null {
  const drawn = drawnByMesh.get(mesh);
  return drawn?.model?.root ?? drawn?.shape ?? null;
}

/** Frees what's kept for a mesh, which is made again if the mesh is drawn again. */
export function releaseMesh(originalMesh: ThreeMesh): void {
  drawnByMesh.get(originalMesh)?.dispose();
  drawnByMesh.delete(originalMesh);
}

function getDrawnMesh(originalMesh: ThreeMesh): DrawnMesh {
  let drawn = drawnByMesh.get(originalMesh);
  if (drawn === undefined) {
    drawn = new DrawnMesh();
    drawnByMesh.set(originalMesh, drawn);
    disposeWhenCollected(originalMesh, drawn);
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

/** Disposes of a shape's material. Its geometry and texture are kept, and disposed of, separately. */
function disposeShapeMaterials(shape: Three.Mesh): void {
  for (const material of getMaterials(shape)) {
    material.dispose();
  }
}

/** Returns the object for a mesh in a scene, changed to match how the mesh is now. */
export function createObject3D(
  modules: ThreeModules,
  mesh: ThreeMesh,
  originalMesh: ThreeMesh,
  renderArgs: BrowserCanvasObjectRendererArgs<ThreeScene>,
): Three.Object3D | null {
  const { THREE, cloneModel } = modules;
  switch (mesh.objectType) {
    case ThreeObjectType.BOX:
      return createBox(modules, mesh as ThreeBox, originalMesh, renderArgs);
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

function createBox(
  { THREE, RoundedBoxGeometry }: ThreeModules,
  box: ThreeBox,
  originalMesh: ThreeMesh,
  renderArgs: BrowserCanvasObjectRendererArgs<ThreeScene>,
): Three.Mesh {
  const { width, height, depth } = box;
  // A rounded edge can't be more than half the box's smallest side
  const radius = Math.max(0, Math.min(box.cornerRadius, width / 2, height / 2, depth / 2));
  const geometry = getDrawnMesh(originalMesh).geometry.get([width, height, depth, radius], () =>
    radius > 0
      ? new RoundedBoxGeometry(width, height, depth, ROUNDED_BOX_SEGMENTS, radius)
      : new THREE.BoxGeometry(width, height, depth),
  );
  const object = updateMesh(THREE, originalMesh, geometry, box);
  updateBoxFront(THREE, box, originalMesh, object, renderArgs);
  return object;
}

/** Draws a box's front objects on a flat mesh just in front of its front face. */
function updateBoxFront(
  THREE: typeof Three,
  box: ThreeBox,
  originalMesh: ThreeMesh,
  object: Three.Mesh,
  renderArgs: BrowserCanvasObjectRendererArgs<ThreeScene>,
): void {
  const drawn = getDrawnMesh(originalMesh);
  const textureSize = Size({
    width: box.textureWidth ?? box.width * BOX_FRONT_DENSITY,
    height: box.textureHeight ?? box.height * BOX_FRONT_DENSITY,
  });
  const texture =
    box.front.length === 0 || box.width <= 0 || box.height <= 0
      ? null
      : drawObjectsToTexture(THREE, originalMesh, box.front, textureSize, renderArgs);
  if (texture === null) {
    if (drawn.front !== null) {
      object.remove(drawn.front);
    }
    return;
  }

  const geometry = drawn.frontGeometry.get(
    [box.width, box.height],
    () => new THREE.PlaneGeometry(box.width, box.height),
  );
  if (drawn.front === null) {
    drawn.front = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ transparent: true }));
    // What's see-through around the objects isn't drawn, so it doesn't hide what's behind it
    drawn.front.material.alphaTest = 0.01;
    // A flat picture of slide objects would cast a solid rectangle, whatever is see-through in it
    drawn.front.userData.castsNoShadow = true;
  }
  const front = drawn.front;
  front.geometry = geometry;
  // Just in front of the face, so that the face doesn't show through it
  front.position.set(0, 0, box.depth / 2 + Math.max(box.depth * 0.005, 0.0005));
  const { material } = front;
  material.opacity = box.opacity;
  if (material.map !== texture) {
    material.map = texture;
    material.needsUpdate = true;
  }
  // The box's mesh is kept from one frame to the next, so this only adds it the first time
  if (front.parent !== object) {
    object.add(front);
  }
}

/**
 * Draws slide objects to a texture for a mesh, in a coordinate system of the given size, which is
 * also the texture's size in pixels. Returns null if there's nothing to draw it at.
 */
function drawObjectsToTexture(
  THREE: typeof Three,
  originalMesh: ThreeMesh,
  objects: readonly SlideObject[],
  textureSize: Size,
  renderArgs: BrowserCanvasObjectRendererArgs<ThreeScene>,
): Three.CanvasTexture<HTMLCanvasElement> | null {
  if (textureSize.width <= 0 || textureSize.height <= 0) {
    return null;
  }
  const size = Size({
    width: Math.ceil(textureSize.width),
    height: Math.ceil(textureSize.height),
  });
  const texture = getDrawnMesh(originalMesh).texture.get([size.width, size.height], () => {
    const canvas = document.createElement("canvas");
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    // Otherwise, its pixels are kept until it's garbage collected, which can take a while
    texture.addEventListener("dispose", () => (canvas.width = 0));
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

  for (const object of objects) {
    renderArgs.renderObject(object, 1, textureContext);
  }

  texture.needsUpdate = true;
  return texture;
}

function createSphere(
  THREE: typeof Three,
  sphere: ThreeSphere,
  originalMesh: ThreeMesh,
): Three.Mesh {
  const { radius, widthSegments, heightSegments } = sphere;
  const geometry = getDrawnMesh(originalMesh).geometry.get(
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

  const texture = drawObjectsToTexture(
    THREE,
    originalMesh,
    group.objects,
    Size({ width: textureWidth, height: textureHeight }),
    renderArgs,
  );
  if (texture === null) {
    return null;
  }

  const geometry = getDrawnMesh(originalMesh).geometry.get(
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
  const copy = updateModelCopy(THREE, cloneModel, drawn.model, model, getCurrentObject);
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
