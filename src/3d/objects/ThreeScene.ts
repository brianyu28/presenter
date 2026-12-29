import { LiveProps } from "../../live/values/LiveValue";
import { Anchor, DEFAULT_ANCHOR } from "../../types/Anchor";
import { Color } from "../../types/Color";
import { SlideObject } from "../../types/SlideObject";
import { defined } from "../../utils/core/defined";
import { THREE_SCENE_RENDERER } from "../renderers/threeSceneRenderer";
import { ThreeSceneRenderer } from "../types/ThreeSceneRenderer";
import { ThreeCameraType } from "./ThreeCameraType";
import { ThreeMesh } from "./ThreeMesh";
import { ThreeObjectType } from "./ThreeObjectType";
import { ThreeToneMapping } from "./ThreeToneMapping";

export interface ThreeScene extends SlideObject {
  readonly objectType: typeof ThreeObjectType.SCENE;
  readonly anchor: Anchor;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly meshes: ThreeMesh[];
  /** An image to show where the scene can't be drawn, like an `Image`'s `src`. */
  readonly fallbackSrc: string | null;
  readonly fallbackCornerRadius: number;
  readonly fallbackSmooth: boolean;
  readonly cameraType: ThreeCameraType;
  readonly cameraX: number;
  readonly cameraY: number;
  readonly cameraZ: number;
  readonly cameraFov: number;
  readonly cameraOrthographicHeight: number | null;
  readonly cameraNear: number;
  readonly cameraFar: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly targetZ: number;
  readonly backgroundColor: Color | null;
  readonly ambientLightColor: Color;
  readonly ambientLightIntensity: number;
  readonly directionalLightColor: Color;
  readonly directionalLightIntensity: number;
  readonly directionalLightX: number;
  readonly directionalLightY: number;
  readonly directionalLightZ: number;
  /**
   * Whether the directional light casts shadows from the meshes onto each other. Presenter groups,
   * wireframes, and meshes that are mostly see-through don't cast them.
   */
  readonly shadows: boolean;
  /**
   * The height of an invisible floor that shows shadows, or null for none. With shadows, it makes
   * objects look like they're standing on something, without drawing the floor itself.
   */
  readonly shadowFloorY: number | null;
  /** How dark shadows on the floor are, from 0 to 1 */
  readonly shadowFloorOpacity: number;
  /**
   * How strongly soft light from all around, like in a photo studio, lights the scene. It makes
   * models from Blender look like they do there, with their metal and shine.
   */
  readonly environmentLightIntensity: number;
  /**
   * How the scene's lighting is mapped to colors on screen. A filmic one softens bright highlights,
   * like in Blender, while none keeps flat colors exact.
   */
  readonly toneMapping: ThreeToneMapping;
  /** How bright the scene is, before tone mapping */
  readonly exposure: number;
  /** What draws the scene, which loads three the first time that it's needed. */
  readonly renderer: ThreeSceneRenderer;
}

export type ThreeSceneProps = LiveProps<Omit<ThreeScene, "objectType" | "meshes" | "renderer">>;

export function ThreeScene(meshes: ThreeMesh[], props: ThreeSceneProps | null = null): ThreeScene {
  return SlideObject({
    objectType: ThreeObjectType.SCENE,
    anchor: DEFAULT_ANCHOR,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    meshes,
    fallbackSrc: null,
    fallbackCornerRadius: 0,
    fallbackSmooth: true,
    cameraType: ThreeCameraType.PERSPECTIVE,
    cameraX: 0,
    cameraY: 0,
    cameraZ: 5,
    cameraFov: 50,
    cameraOrthographicHeight: null,
    cameraNear: 0.1,
    cameraFar: 2000,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    backgroundColor: null,
    ambientLightColor: Color.WHITE,
    ambientLightIntensity: 1,
    directionalLightColor: Color.WHITE,
    directionalLightIntensity: 2,
    directionalLightX: 3,
    directionalLightY: 4,
    directionalLightZ: 5,
    shadows: false,
    shadowFloorY: null,
    shadowFloorOpacity: 0.25,
    environmentLightIntensity: 0,
    toneMapping: ThreeToneMapping.NONE,
    exposure: 1,
    renderer: THREE_SCENE_RENDERER,
    ...defined(props as Partial<ThreeScene> | null),
  });
}
