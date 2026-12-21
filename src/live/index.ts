import { Update, UpdateParams } from "../types/Update";
import { LiveInput } from "./inputs/LiveInput";
import { LiveProps } from "./values/LiveValue";

export type {
  ChoiceOptions,
  ChoiceValues,
  HistogramBin,
  LiveQuestion,
  NumberInputOptions,
  NumberStats,
  NumberValues,
  QuestionsOptions,
  QuestionsValues,
  ReactionsOptions,
  ReactionsValues,
  SampleText,
  ScaleOptions,
  ScaleValues,
  TextInputOptions,
  TextValues,
} from "./inputs/inputs";
export {
  Choice,
  DEFAULT_REACTIONS,
  getStats,
  NumberInput,
  Questions,
  Reactions,
  Scale,
  TextInput,
} from "./inputs/inputs";
export type { CommonValues, InputOptions } from "./inputs/LiveInput";
export { isLiveInput, type LiveInput } from "./inputs/LiveInput";
export { liveAudienceUrl, LiveQRCode, liveViewerCount } from "./liveObjects";
export type { LiveResponse } from "./protocol/log";
export type { LiveNames } from "./protocol/messages";
export type { Live, LiveData, LiveProps } from "./values/LiveValue";
export { isLiveValue, LiveValue } from "./values/LiveValue";

/** Opens an input for answers, from this build until it's closed or the slide changes. */
export function Open<T extends LiveInput>(input: T, params: UpdateParams<T> = {}): Update<T> {
  return Update(input, { open: true } as LiveProps<Omit<T, "objectType">>, params);
}

/** Closes an input, so the audience can't answer it any more. */
export function Close<T extends LiveInput>(input: T, params: UpdateParams<T> = {}): Update<T> {
  return Update(input, { open: false } as LiveProps<Omit<T, "objectType">>, params);
}
