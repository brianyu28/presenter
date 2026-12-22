export const TransitionType = {
  /** Moves the objects that two slides share, and fades the rest. */
  MATCH: "Match",
} as const;

export type TransitionType = (typeof TransitionType)[keyof typeof TransitionType];
