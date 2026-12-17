export const VerticalAlignment = {
  TOP: "top",
  MIDDLE: "middle",
  BOTTOM: "bottom",
} as const;

export type VerticalAlignment = (typeof VerticalAlignment)[keyof typeof VerticalAlignment];

export const DEFAULT_VERTICAL_ALIGNMENT: VerticalAlignment = VerticalAlignment.TOP;
