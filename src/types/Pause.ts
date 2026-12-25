import { defined } from "../utils/core/defined";
import { AnimationType } from "./AnimationType";
import { BaseUnitSlideAnimation } from "./BaseUnitSlideAnimation";

export interface Pause extends BaseUnitSlideAnimation {
  readonly type: typeof AnimationType.PAUSE;
  readonly duration: number;
  /** Whether what comes after the pause waits for it, as it does unless it's in a `Sequence`. */
  readonly block?: boolean;
}

export type PauseParams = Partial<Omit<Pause, "block" | "duration" | "type">>;

export function Pause(duration: number = 1000, pauseParams: PauseParams = {}): Pause {
  return {
    type: AnimationType.PAUSE,
    isKey: false,
    duration,
    notes: null,
    shortcut: null,
    ...defined(pauseParams),
  };
}
