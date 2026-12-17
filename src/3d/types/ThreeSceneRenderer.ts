import type { BrowserCanvasObjectRendererArgs } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import type { LoadingStatus, ObjectLoader } from "../../types/ObjectLoader";
import type { ThreeScene } from "../objects/ThreeScene";

/**
 * Draws 3D scenes in browsers. Each scene carries one, so that Presenter.js can draw scenes without
 * depending on three.
 */
export interface ThreeSceneRenderer extends ObjectLoader {
  /** Draws a scene now if it can, or starts loading what it needs. */
  readonly draw: (args: BrowserCanvasObjectRendererArgs<ThreeScene>) => LoadingStatus;

  /** Loads three and a scene's models. Rejects if three can't load, such as when it isn't installed. */
  readonly load: (scene: ThreeScene) => Promise<void>;
}
