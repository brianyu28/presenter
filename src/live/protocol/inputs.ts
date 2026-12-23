import { countDecimals } from "../../utils/objects/text/formatNumber";

/**
 * What an open input asks of the audience, as the relay and the audience page see it. Inputs are
 * plain data so that a relay can check answers without knowing anything else about a
 * presentation.
 */

/** Pick one option, or several with `multiple`. */
export interface ChoiceSpec {
  readonly kind: "choice";
  readonly options: readonly string[];
  readonly multiple: boolean;
}

/** Type a number. */
export interface NumberSpec {
  readonly kind: "number";
  readonly min: number | null;
  readonly max: number | null;
  /** Answers are rounded to a multiple of this, if given. */
  readonly step: number | null;
  readonly placeholder: string | null;
}

/** Pick a number on a slider. */
export interface ScaleSpec {
  readonly kind: "scale";
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** Labels for the two ends of the slider, like "Disagree" and "Agree". */
  readonly labels: readonly [string, string] | null;
}

/** Type a short answer. */
export interface TextSpec {
  readonly kind: "text";
  readonly maxLength: number;
  readonly placeholder: string | null;
  /** Answers stay hidden until the presenter approves them. */
  readonly moderated: boolean;
  /** How many answers can be featured at once. */
  readonly maxFeatured: number;
}

/** Ask questions, and upvote other people's if they're public. */
export interface QuestionsSpec {
  readonly kind: "questions";
  readonly maxLength: number;
  /** Questions are hidden until the presenter approves them. */
  readonly moderated: boolean;
  /** Viewers see and upvote each other's questions, rather than only the presenter seeing them. */
  readonly public: boolean;
  /** How many questions can be featured at once. */
  readonly maxFeatured: number;
}

/** Send emoji reactions. */
export interface ReactionsSpec {
  readonly kind: "reactions";
  readonly emoji: readonly string[];
  /** Viewers see each other's reactions, rather than only the presenter seeing them. */
  readonly public: boolean;
}

export type InputKindSpec =
  ChoiceSpec | NumberSpec | ScaleSpec | TextSpec | QuestionsSpec | ReactionsSpec;

export type InputKind = InputKindSpec["kind"];

/** An input that's open, as sent to the relay and the audience. */
export type InputSpec = InputKindSpec & {
  /** A stable name for the input, under which the log keeps its responses. */
  readonly id: string;
  readonly prompt: string | null;
  /** Keep every answer from a viewer, rather than only their latest. */
  readonly allowMultiple: boolean;
};

/** The longest answer a relay accepts, in characters, whatever an input allows. */
export const MAX_TEXT_LENGTH = 1000;

/** The most that a relay accepts of an input, and how many can be open at once. */
export const INPUT_LIMITS = {
  openInputs: 16,
  /** Options of a choice, or emoji of reactions. */
  options: 32,
  optionLength: 200,
  promptLength: 500,
} as const;

const INPUT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;

/** Whether a string can be an input's id. */
export function isValidInputId(id: unknown): id is string {
  return typeof id === "string" && INPUT_ID_PATTERN.test(id);
}

/**
 * Returns what's wrong with an input, like "it has 33 options, and the most is 32", or `null` if a
 * relay will take it. Presentations check inputs as they're created, and relays check them again.
 */
export function findInputProblem(input: InputSpec): string | null {
  if (!isValidInputId(input.id)) {
    return "its id can have only letters, digits, dashes, dots, colons and underscores, up to 64 characters, and must start with a letter or digit";
  }
  if ((input.prompt?.length ?? 0) > INPUT_LIMITS.promptLength) {
    return `its prompt is longer than ${INPUT_LIMITS.promptLength} characters`;
  }
  switch (input.kind) {
    case "choice":
      return findOptionsProblem(input.options, "option");
    case "reactions":
      return findOptionsProblem(input.emoji, "emoji");
    case "number": {
      const { min, max, step } = input;
      if (![min, max, step].every((value) => value === null || Number.isFinite(value))) {
        return "its `min`, `max` and `step` must be numbers";
      }
      if (min !== null && max !== null && max < min) {
        return "its `max` is less than its `min`";
      }
      return step !== null && step <= 0 ? "its `step` must be more than 0" : null;
    }
    case "scale": {
      const { min, max, step } = input;
      if (![min, max, step].every(Number.isFinite)) {
        return "its `min`, `max` and `step` must be numbers";
      }
      if (max <= min) {
        return "its `max` must be more than its `min`";
      }
      return step <= 0 ? "its `step` must be more than 0" : null;
    }
    case "text":
    case "questions":
      return input.maxLength >= 1 ? null : "its `maxLength` must be at least 1";
  }
}

function findOptionsProblem(options: readonly string[], name: string): string | null {
  const { options: most, optionLength } = INPUT_LIMITS;
  if (options.length === 0) {
    return `it needs at least one ${name}`;
  }
  if (options.length > most) {
    return `it has ${options.length} ${name === "emoji" ? name : `${name}s`}, and the most is ${most}`;
  }
  const repeated = options.find((option, index) => options.indexOf(option) !== index);
  if (repeated !== undefined) {
    return `it has the ${name} "${repeated}" more than once`;
  }
  return options.some((option) => option.length > optionLength)
    ? `it has an ${name} longer than ${optionLength} characters`
    : null;
}

/**
 * Returns an answer to an input in its tidied form, like a trimmed string or a rounded number, or
 * `null` if it isn't a valid answer. Relays and the audience page use the same check.
 */
export function normalizeResponse(input: InputSpec, value: unknown): unknown {
  switch (input.kind) {
    case "choice": {
      if (input.multiple) {
        if (!Array.isArray(value) || value.length === 0) {
          return null;
        }
        const chosen = new Set<string>();
        for (const option of value) {
          if (typeof option !== "string" || !input.options.includes(option)) {
            return null;
          }
          chosen.add(option);
        }
        // Keep the options' own order
        return input.options.filter((option) => chosen.has(option));
      }
      return typeof value === "string" && input.options.includes(value) ? value : null;
    }
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return null;
      }
      const rounded =
        input.step !== null && input.step > 0 ? roundToStep(value, input.step, 0) : value;
      if (!Number.isFinite(rounded) || (input.min !== null && rounded < input.min)) {
        return null;
      }
      if (input.max !== null && rounded > input.max) {
        return null;
      }
      return rounded;
    }
    case "scale": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return null;
      }
      const rounded = roundToStep(value, input.step, input.min);
      return rounded < input.min || rounded > input.max ? null : rounded;
    }
    case "text":
    case "questions": {
      if (typeof value !== "string") {
        return null;
      }
      const text = value.trim().replace(/\s+/g, " ");
      const maxLength = Math.min(input.maxLength, MAX_TEXT_LENGTH);
      return text.length === 0 || text.length > maxLength ? null : text;
    }
    case "reactions":
      // Reactions are sent with their own message, not as responses
      return null;
  }
}

/** Rounds a number to the nearest whole number of steps from another one. */
export function roundToStep(value: number, step: number, start: number): number {
  const rounded = start + Math.round((value - start) / step) * step;
  // Avoid answers like 0.30000000000000004
  return Number(rounded.toFixed(Math.max(countDecimals(step), countDecimals(start))));
}

/** Whether a reaction is one that an input offers. */
export function isValidReaction(input: InputSpec, emoji: unknown): emoji is string {
  return input.kind === "reactions" && typeof emoji === "string" && input.emoji.includes(emoji);
}
