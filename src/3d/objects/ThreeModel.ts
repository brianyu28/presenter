import { LiveProps } from "../../live/values/LiveValue";
import { Color } from "../../types/Color";
import { SlideObject } from "../../types/SlideObject";
import { defined } from "../../utils/core/defined";
import { rememberModelNodes } from "../utils/modelNodes";
import { THREE_MESH_DEFAULTS, ThreeMesh } from "./ThreeMesh";
import { ThreeModelMaterial } from "./ThreeModelMaterial";
import { ThreeModelMorph } from "./ThreeModelMorph";
import { ThreeModelNode } from "./ThreeModelNode";
import { ThreeObjectType } from "./ThreeObjectType";

export interface ThreeModel extends ThreeMesh {
  readonly objectType: typeof ThreeObjectType.MODEL;
  readonly src: string;

  /** Overrides every material in the imported model. */
  readonly materialColor: Color | null;

  /** Animatable controls for named nodes inside the imported model. */
  readonly nodes: ThreeModelNode[];

  /** Animatable controls for named materials inside the imported model. */
  readonly materials: ThreeModelMaterial[];

  /** Animatable weights for named morph targets (Blender's shape keys) in the imported model. */
  readonly morphs: ThreeModelMorph[];

  /** The name of an animation in the model, like one made in Blender, to pose it with. */
  readonly clip: string | null;
  /**
   * How far into the clip the model is posed, in milliseconds. Animate it to play the clip, with
   * `Easing.LINEAR` to play it at its own speed.
   */
  readonly clipTime: number;
  /** Whether the clip starts again after it ends, rather than stopping at its last pose. */
  readonly clipLoop: boolean;

  /** Logs available node and material names to the console once the model is loaded. */
  readonly debugNames: boolean;
}

export function ThreeModel(props: LiveProps<ThreeModel> | null = null): ThreeModel {
  const model: ThreeModel = SlideObject({
    objectType: ThreeObjectType.MODEL,
    ...THREE_MESH_DEFAULTS,
    src: "",
    materialColor: null,
    nodes: [],
    materials: [],
    morphs: [],
    clip: null,
    clipTime: 0,
    clipLoop: false,
    debugNames: false,
    ...defined(props as Partial<ThreeModel> | null),
  });
  rememberModelNodes(model);
  return model;
}
