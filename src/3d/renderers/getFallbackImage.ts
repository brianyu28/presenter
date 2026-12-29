import { Image } from "../../objects/Image";
import { ThreeScene } from "../objects/ThreeScene";

/** Returns the image that's shown instead of a scene where 3D can't be drawn, or `null` without one. */
export function getFallbackImage(scene: ThreeScene): Image | null {
  if (scene.fallbackSrc === null) {
    return null;
  }
  const { anchor, description, height, opacity, width, x, y } = scene;
  return Image({
    ...{ anchor, description, height, opacity, width, x, y },
    cornerRadius: scene.fallbackCornerRadius,
    smooth: scene.fallbackSmooth,
    src: scene.fallbackSrc,
  });
}
