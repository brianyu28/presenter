import { ObjectType } from "../../types/ObjectType";
import { SlideObject } from "../../types/SlideObject";
import { InputKindSpec, InputSpec, isValidInputId } from "../protocol/inputs";
import { LiveResponse } from "../protocol/log";
import { LiveData, LiveDataSource, LiveValue } from "../values/LiveValue";

/**
 * Something the audience answers on their phones, like a poll. It draws nothing on the slide;
 * instead, it's open for answers while it's on the current build with `open` set, and its live
 * values, like a poll's counts, can be shown by any object.
 */
export interface LiveInput extends SlideObject {
  readonly objectType: typeof ObjectType.LIVE_INPUT;
  /** A stable name for the input, under which the response log keeps its answers. */
  readonly id: string;
  /** Whether the audience can answer it now. `Open` and `Close` animations change this. */
  readonly open: boolean;
  /** What the audience is asked, as sent to the relay. */
  readonly spec: InputSpec;
  /** For reactions: whether they float up over the slides on the presenter's screen. */
  readonly overlay: boolean;
}

/** Options every input takes. */
export interface InputOptions {
  /** The question, shown on the audience page. */
  readonly prompt?: string;
  /** Keep every answer from each viewer, rather than only their latest. */
  readonly allowMultiple?: boolean;
  /** Whether it's open before any animation opens it. */
  readonly open?: boolean;
  /** A screen-reader description, like other objects have. */
  readonly description?: string;
}

export function isLiveInput(object: unknown): object is LiveInput {
  return (
    typeof object === "object" &&
    object !== null &&
    (object as SlideObject).objectType === ObjectType.LIVE_INPUT
  );
}

/**
 * Makes an input object with live values. The values are kept off the object's own properties, so
 * they're not copied into each build's state.
 */
export function createInput<V extends object>(
  id: string,
  options: InputOptions,
  kindSpec: InputKindSpec,
  sample: () => LiveResponse[],
  values: (responses: (data: LiveData) => readonly LiveResponse[]) => V,
  overlay: boolean = false,
): LiveInput & V {
  if (!isValidInputId(id)) {
    throw new Error(
      `"${id}" can't be an input's id: use up to 64 letters, digits, dashes, dots, colons and underscores.`,
    );
  }
  const spec = {
    ...kindSpec,
    id,
    prompt: options.prompt ?? null,
    allowMultiple: kindSpec.kind === "questions" ? true : (options.allowMultiple ?? false),
  } as InputSpec;

  let sampleResponses: LiveResponse[] | null = null;
  const source: LiveDataSource = {
    id,
    allowMultiple: spec.allowMultiple,
    sampleResponses: () => (sampleResponses ??= sample()),
  };

  const input: LiveInput = SlideObject({
    objectType: ObjectType.LIVE_INPUT,
    description: options.description ?? null,
    id,
    open: options.open ?? false,
    spec,
    overlay,
  });
  const liveValues = values((data) => data.responses(source));
  for (const [key, value] of Object.entries(liveValues)) {
    Object.defineProperty(input, key, { value, enumerable: false });
  }
  return input as LiveInput & V;
}

/** Makes made-up responses for sample data. */
export function sampleResponses(values: readonly unknown[]): LiveResponse[] {
  return values.map((value, index) => ({
    id: index + 1,
    participant: `sample-${index + 1}`,
    name: null,
    value,
    time: 0,
    approved: true,
    answered: false,
    featuredAt: null,
    votes: 0,
  }));
}

/** Live values every input has. */
export interface CommonValues<T> {
  /** Every response that counts, oldest first, with who sent it and when. */
  readonly responses: LiveValue<readonly LiveResponse<T>[]>;
  /** How many responses count. */
  readonly count: LiveValue<number>;
}

export function commonValues<T>(
  responses: (data: LiveData) => readonly LiveResponse[],
): CommonValues<T> {
  return {
    responses: LiveValue((data) => responses(data) as readonly LiveResponse<T>[]),
    count: LiveValue((data) => responses(data).length),
  };
}
