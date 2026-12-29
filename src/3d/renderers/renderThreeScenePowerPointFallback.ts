import { renderImage } from "../../export/powerpoint-renderer/objects/renderImage";
import { PowerPointObjectRenderer } from "../../export/powerpoint-renderer/types/PowerPointObjectRenderer";
import { ThreeScene } from "../objects/ThreeScene";
import { getFallbackImage } from "./getFallbackImage";

export const renderThreeScenePowerPointFallback: PowerPointObjectRenderer<ThreeScene> = (args) => {
  const image = getFallbackImage(args.object);
  if (image !== null) {
    renderImage({ ...args, object: image });
  }
};
