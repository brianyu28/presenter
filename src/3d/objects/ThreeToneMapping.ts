/** How a scene's lighting is mapped to colors on screen. */
export const ThreeToneMapping = {
  /** Colors as they are, which keeps flat colors exact */
  NONE: "None",
  /** Keeps colors close to their own, while softening bright highlights */
  NEUTRAL: "Neutral",
  /** A filmic look, with deeper contrast */
  ACES: "ACES",
  /** A filmic look that keeps bright colors from turning white */
  AGX: "AgX",
} as const;

export type ThreeToneMapping = (typeof ThreeToneMapping)[keyof typeof ThreeToneMapping];
