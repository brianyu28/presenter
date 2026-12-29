import { renderImage } from "../../renderer/browser-canvas/objects/renderImage";
import { BrowserCanvasObjectRenderer } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { ThreeScene } from "../objects/ThreeScene";
import { getFallbackImage } from "./getFallbackImage";

export const renderThreeSceneFallback: BrowserCanvasObjectRenderer<ThreeScene> = (args) => {
  const image = getFallbackImage(args.object);
  if (image !== null) {
    renderImage({ ...args, object: image });
  }
};
