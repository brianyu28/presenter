import { InputSpec, isValidInputId, MAX_TEXT_LENGTH } from "../protocol/inputs";
import { AudienceState, LiveNames } from "../protocol/messages";

const MAX_INPUTS = 16;
const MAX_OPTIONS = 32;
const MAX_LABEL_LENGTH = 200;
const MAX_PROMPT_LENGTH = 500;
const NAMES: readonly LiveNames[] = ["off", "optional", "required"];

/**
 * Checks an audience state from a presenter and returns a copy with only the fields the relay
 * knows, or `null` if it isn't valid. Relays use the copy to check answers and send it to viewers.
 */
export function sanitizeAudience(value: unknown): AudienceState | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { title, names, inputs } = value as Record<string, unknown>;
  if (!Array.isArray(inputs) || inputs.length > MAX_INPUTS) {
    return null;
  }

  const specs: InputSpec[] = [];
  const ids = new Set<string>();
  for (const input of inputs) {
    const spec = sanitizeInput(input);
    if (spec === null || ids.has(spec.id)) {
      return null;
    }
    ids.add(spec.id);
    specs.push(spec);
  }

  return {
    title: typeof title === "string" ? title.slice(0, MAX_PROMPT_LENGTH) : null,
    names: NAMES.includes(names as LiveNames) ? (names as LiveNames) : "off",
    inputs: specs,
  };
}

function sanitizeInput(value: unknown): InputSpec | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const input = value as Record<string, unknown>;
  if (!isValidInputId(input.id)) {
    return null;
  }
  const base = {
    id: input.id,
    prompt: typeof input.prompt === "string" ? input.prompt.slice(0, MAX_PROMPT_LENGTH) : null,
    allowMultiple: input.allowMultiple === true,
  };

  switch (input.kind) {
    case "choice": {
      const options = strings(input.options);
      return options === null || options.length === 0
        ? null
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
      const min = numberOrNull(input.min);
      const max = numberOrNull(input.max);
      const step = numberOrNull(input.step);
      if (min === null || max === null || step === null || step <= 0 || max <= min) {
        return null;
      }
      const labels = strings(input.labels);
      return {
        ...base,
        kind: "scale",
        min,
        max,
        step,
        labels: labels !== null && labels.length === 2 ? [labels[0]!, labels[1]!] : null,
      };
    }
    case "text":
      return {
        ...base,
        kind: "text",
        maxLength: length(input.maxLength),
        placeholder: stringOrNull(input.placeholder),
        moderated: input.moderated === true,
        maxFeatured: maxFeatured(input.maxFeatured),
      };
    case "questions":
      return {
        ...base,
        kind: "questions",
        allowMultiple: true,
        maxLength: length(input.maxLength),
        moderated: input.moderated === true,
        public: input.public === true,
        maxFeatured: maxFeatured(input.maxFeatured),
      };
    case "reactions": {
      const emoji = strings(input.emoji);
      return emoji === null || emoji.length === 0
        ? null
        : { ...base, kind: "reactions", emoji, public: input.public === true };
    }
    default:
      return null;
  }
}

function strings(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_OPTIONS) {
    return null;
  }
  const result = value.filter((item): item is string => typeof item === "string");
  if (result.length !== value.length || new Set(result).size !== result.length) {
    return null;
  }
  return result.map((item) => item.slice(0, MAX_LABEL_LENGTH));
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value.slice(0, MAX_LABEL_LENGTH) : null;
}

function maxFeatured(value: unknown): number {
  return typeof value === "number" && value >= 1 ? Math.min(Math.floor(value), 100) : 1;
}

function length(value: unknown): number {
  return typeof value === "number" && value >= 1
    ? Math.min(Math.floor(value), MAX_TEXT_LENGTH)
    : MAX_TEXT_LENGTH;
}
