import { Color } from "../../types/Color";
import { SlideObject } from "../../types/SlideObject";
import type { ThreeModelNode } from "./ThreeModelNode";

export interface ThreeMesh extends SlideObject {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Not used, since meshes turn around each axis with the properties below. */
  readonly rotation: 0;
  readonly rotationX: number;
  readonly rotationY: number;
  readonly rotationZ: number;
  readonly scale: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly scaleZ: number;
  readonly color: Color;
  readonly wireframe: boolean;

  /**
   * What the mesh moves with: another mesh in the scene, or a node in a model, like a hand. Its
   * position, rotation and scale are then measured from its parent, so it moves, turns, shrinks
   * and fades with it. Changing it keeps the mesh where it is, so that it doesn't jump: animate
   * its position along with it to move it somewhere on its new parent.
   */
  readonly parent: ThreeMesh | ThreeModelNode | null;
}

export const THREE_MESH_DEFAULTS = {
  x: 0,
  y: 0,
  z: 0,
  rotationX: 0,
  rotationY: 0,
  rotationZ: 0,
  scale: 1,
  scaleX: 1,
  scaleY: 1,
  scaleZ: 1,
  color: Color.WHITE,
  wireframe: false,
  parent: null,
} as const;
