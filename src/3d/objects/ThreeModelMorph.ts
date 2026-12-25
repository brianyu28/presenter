import { SlideObject } from "../../types/SlideObject";
import { defined } from "../../utils/core/defined";
import { ThreeObjectType } from "./ThreeObjectType";

/**
 * Controls one of a model's morph targets, which Blender calls shape keys: a
 * way of moving the model's vertices that it was exported with. Animating its
 * weight reshapes the model smoothly, without loading another one.
 */
export interface ThreeModelMorph extends SlideObject {
  readonly objectType: typeof ThreeObjectType.MODEL_MORPH;

  /** The morph target's name, which is the shape key's name in Blender. */
  readonly name: string | null;

  /**
   * How much of the morph target is applied: 0 is the model as exported, and 1 is the whole of
   * the shape key. Other values, including negative ones and ones above 1, scale it.
   */
  readonly weight: number;
}

export function ThreeModelMorph(props: Partial<ThreeModelMorph> | null = null): ThreeModelMorph {
  return SlideObject({
    objectType: ThreeObjectType.MODEL_MORPH,
    name: null,
    weight: 0,
    ...defined(props),
  });
}
