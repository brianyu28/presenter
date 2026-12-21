import {
  findInputProblem,
  INPUT_LIMITS,
  InputSpec,
  isValidInputId,
  MAX_TEXT_LENGTH,
} from "../protocol/inputs";
import { AudienceState, LiveNames } from "../protocol/messages";

const NAMES: readonly LiveNames[] = ["off", "optional", "required"];
const MAX_FEATURED = 100;

export interface SanitizedAudience {
  readonly audience: AudienceState;
  /** What's wrong with each input that was left out, as sentences. */
  readonly problems: readonly string[];
}

/**
 * Checks an audience state from a presenter and returns a copy with only the fields the relay
 * knows, or `null` if it isn't one. Relays use the copy to check answers and send it to viewers.
 * Inputs that aren't valid, or that this relay is too old to know, are left out of it.
 */
export function sanitizeAudience(value: unknown): SanitizedAudience | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { title, names, inputs } = value as Record<string, unknown>;
  if (!Array.isArray(inputs)) {
    return null;
  }

  const specs: InputSpec[] = [];
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const input of inputs as unknown[]) {
    const spec = sanitizeInput(input);
    const problem =
      typeof spec === "string"
        ? spec
        : ids.has(spec.id)
          ? "another input has the same id"
          : specs.length >= INPUT_LIMITS.openInputs
            ? `only ${INPUT_LIMITS.openInputs} inputs can be open at once`
            : findInputProblem(spec);
    if (typeof spec === "string" || problem !== null) {
      problems.push(`The input "${nameOf(input)}" isn't open: ${problem}.`);
      continue;
    }
    ids.add(spec.id);
    specs.push(spec);
  }

  return {
    audience: {
      title: typeof title === "string" ? title.slice(0, INPUT_LIMITS.promptLength) : null,
      names: NAMES.includes(names as LiveNames) ? (names as LiveNames) : "off",
      inputs: specs,
    },
    problems,
  };
}

function nameOf(input: unknown): string {
  const id = typeof input === "object" && input !== null ? (input as { id?: unknown }).id : null;
  return typeof id === "string" ? id.slice(0, 64) : "?";
}

/** Returns an input with only the fields that its kind has, or what's wrong if it lacks one. */
function sanitizeInput(value: unknown): InputSpec | string {
  if (typeof value !== "object" || value === null) {
    return "it isn't an input";
  }
  const input = value as Record<string, unknown>;
  if (!isValidInputId(input.id)) {
    return "its id isn't valid";
  }
  const base = {
    id: input.id,
    prompt: typeof input.prompt === "string" ? input.prompt : null,
    allowMultiple: input.allowMultiple === true,
  };

  switch (input.kind) {
    case "choice": {
      const options = strings(input.options);
      return options === null
        ? "its options must be text"
        : { ...base, kind: "choice", options, multiple: input.multiple === true };
    }
    case "number":
      return {
        ...base,
        kind: "number",
        min: numberOrNull(input.min),
        max: numberOrNull(input.max),
        step: numberOrNull(input.step),
        placeholder: stringOrNull(input.placeholder),
      };
    case "scale": {
      const labels = strings(input.labels);
      return {
        ...base,
        kind: "scale",
        min: numberOrNull(input.min) ?? NaN,
        max: numberOrNull(input.max) ?? NaN,
        step: numberOrNull(input.step) ?? NaN,
        labels: labels?.length === 2 ? [shorten(labels[0]!), shorten(labels[1]!)] : null,
      };
    }
    case "text":
      return {
        ...base,
        kind: "text",
        maxLength: maxLength(input.maxLength),
        placeholder: stringOrNull(input.placeholder),
        moderated: input.moderated === true,
        maxFeatured: maxFeatured(input.maxFeatured),
      };
    case "questions":
      return {
        ...base,
        kind: "questions",
        allowMultiple: true,
        maxLength: maxLength(input.maxLength),
        moderated: input.moderated === true,
        public: input.public === true,
        maxFeatured: maxFeatured(input.maxFeatured),
      };
    case "reactions": {
      const emoji = strings(input.emoji);
      return emoji === null
        ? "its emoji must be text"
        : { ...base, kind: "reactions", emoji, public: input.public === true };
    }
    default:
      return "this relay doesn't know its kind, so Presenter.js may need updating on the relay";
  }
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
    ? (value as string[]).slice()
    : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? shorten(value) : null;
}

function shorten(text: string): string {
  return text.slice(0, INPUT_LIMITS.optionLength);
}

function maxFeatured(value: unknown): number {
  return typeof value === "number" && value >= 1 ? Math.min(Math.floor(value), MAX_FEATURED) : 1;
}

function maxLength(value: unknown): number {
  return typeof value === "number" && value >= 1
    ? Math.min(Math.floor(value), MAX_TEXT_LENGTH)
    : MAX_TEXT_LENGTH;
}
