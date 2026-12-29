export const ImageType = {
  Browser: "browser",
  Node: "node",
} as const;

export type ImageType = (typeof ImageType)[keyof typeof ImageType];

export interface BrowserImage {
  readonly type: typeof ImageType.Browser;
  /** A canvas is for a frame of a video */
  readonly image: HTMLImageElement | HTMLCanvasElement;
}

export interface NodeImage {
  readonly type: typeof ImageType.Node;
  readonly image: HTMLImageElement;
}

/**
 * A unified Image type that works in both browser and Node.js environments.
 */
export type UnifiedImage = BrowserImage | NodeImage;
