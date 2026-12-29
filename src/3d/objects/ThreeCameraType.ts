export const ThreeCameraType = {
  ORTHOGRAPHIC: "orthographic",
  PERSPECTIVE: "perspective",
} as const;

export type ThreeCameraType = (typeof ThreeCameraType)[keyof typeof ThreeCameraType];
