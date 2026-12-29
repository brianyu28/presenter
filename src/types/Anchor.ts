export const Anchor = {
  TOP_LEFT: "top-left",
  TOP: "top",
  TOP_RIGHT: "top-right",
  LEFT: "left",
  CENTER: "center",
  RIGHT: "right",
  BOTTOM_LEFT: "bottom-left",
  BOTTOM: "bottom",
  BOTTOM_RIGHT: "bottom-right",
} as const;

export type Anchor = (typeof Anchor)[keyof typeof Anchor];

export const DEFAULT_ANCHOR: Anchor = Anchor.TOP_LEFT;
