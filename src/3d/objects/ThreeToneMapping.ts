/** How a scene's lighting is mapped to colors on screen. */
export const ThreeToneMapping = {
  /** Colors as they are, which keeps flat colors exact */
  NONE: "none",
  /** Keeps colors close to their own, while softening bright highlights */
  NEUTRAL: "neutral",
  /** A filmic look, with deeper contrast */
  ACES: "aces",
  /** A filmic look that keeps bright colors from turning white */
  AGX: "agx",
} as const;

export type ThreeToneMapping = (typeof ThreeToneMapping)[keyof typeof ThreeToneMapping];
