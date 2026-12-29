export const ObjectType = {
  ARROW: "Arrow",
  CIRCLE: "Circle",
  /** What a spotlight draws, which covers the whole canvas. */
  DIMMING: "Dimming",
  EQUATION: "Equation",
  GROUP: "Group",
  IMAGE: "Image",
  LINE: "Line",
  /** An input for the live audience, which draws nothing. */
  LIVE_INPUT: "LiveInput",
  MASK: "Mask",
  PATH: "Path",
  POLYGON: "Polygon",
  RECTANGLE: "Rectangle",
  SLIDE_OBJECT: "SlideObject",
  SVG: "SVG",
  TEXT: "Text",
  VIDEO: "Video",
  WEB_VIEW: "WebView",
} as const;

export type ObjectType = (typeof ObjectType)[keyof typeof ObjectType];
