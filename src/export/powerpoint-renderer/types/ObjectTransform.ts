/** Converts an object's coordinates to slide coordinates, by scaling and then translating them. */
export interface ObjectTransform {
  readonly translateX: number;
  readonly translateY: number;
  readonly scale: number;
}

export const DEFAULT_OBJECT_TRANSFORM: ObjectTransform = {
  translateX: 0,
  translateY: 0,
  scale: 1,
};
