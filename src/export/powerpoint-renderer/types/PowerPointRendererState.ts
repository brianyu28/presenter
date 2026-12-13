import { UnifiedImage } from "../../../renderer/browser-canvas/types/UnifiedImage";

export interface PowerPointRendererState {
  readonly imageById: Record<string, UnifiedImage>;
  readonly imagePathById: Record<string, string>;
}

export const POWERPOINT_RENDERER_DEFAULT_STATE: PowerPointRendererState = Object.freeze({
  imageById: {},
  imagePathById: {},
});
