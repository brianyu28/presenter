import { LiveProps } from "../../live/values/LiveValue";
import { SlideObject } from "../../types/SlideObject";
import { defined } from "../../utils/core/defined";
import { THREE_MESH_DEFAULTS, ThreeMesh } from "./ThreeMesh";
import { ThreeObjectType } from "./ThreeObjectType";

/** How many units of a box's front coordinate system there are for each unit of its size. */
export const BOX_FRONT_DENSITY = 500;

export interface ThreeBox extends ThreeMesh {
  readonly objectType: typeof ThreeObjectType.BOX;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** How rounded its edges and corners are, as a radius. 0 is a sharp-edged box. */
  readonly cornerRadius: number;
  /**
   * Slide objects drawn on its front face (the side facing +z), like text on a tile. They move,
   * turn, and grow with the box, and can be animated like any other slide objects.
   *
   * They're positioned in a coordinate system of `textureWidth` by `textureHeight` that covers
   * the face. By default it has 500 units for each unit of the box's size, so a 1 by 1 face is
   * 500 by 500, and its center is (250, 250).
   */
  readonly front: SlideObject[];
  /** The width of the coordinate system that `front` is drawn in. */
  readonly textureWidth: number | null;
  /** The height of the coordinate system that `front` is drawn in. */
  readonly textureHeight: number | null;
}

export function ThreeBox(props: LiveProps<ThreeBox> | null = null): ThreeBox {
  return SlideObject({
    objectType: ThreeObjectType.BOX,
    ...THREE_MESH_DEFAULTS,
    width: 1,
    height: 1,
    depth: 1,
    cornerRadius: 0,
    front: [],
    textureWidth: null,
    textureHeight: null,
    ...defined(props as Partial<ThreeBox> | null),
  });
}
