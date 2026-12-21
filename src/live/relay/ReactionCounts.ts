import { INPUT_LIMITS, isValidInputId } from "../protocol/inputs";
import { ReactionTotals } from "../protocol/messages";

/** The most inputs whose reactions a room counts. */
const MAX_INPUTS = 256;

/** How many of each reaction arrived, by input. */
export class ReactionCounts {
  private readonly inputs = new Map<string, Map<string, number>>();

  /** Adds totals, like ones a room stored or a presenter kept, skipping anything malformed. */
  addTotals(totals: unknown): void {
    if (typeof totals !== "object" || totals === null) {
      return;
    }
    for (const [input, counts] of Object.entries(totals)) {
      if (!isValidInputId(input) || typeof counts !== "object" || counts === null) {
        continue;
      }
      for (const [emoji, count] of Object.entries(counts as Record<string, unknown>).slice(
        0,
        INPUT_LIMITS.options,
      )) {
        if (
          typeof count === "number" &&
          Number.isSafeInteger(count) &&
          count > 0 &&
          emoji.length <= INPUT_LIMITS.optionLength
        ) {
          this.add(input, emoji, count);
        }
      }
    }
  }

  add(input: string, emoji: string, count: number = 1): void {
    let counts = this.inputs.get(input);
    if (counts === undefined) {
      if (this.inputs.size >= MAX_INPUTS) {
        return;
      }
      counts = new Map();
      this.inputs.set(input, counts);
    }
    counts.set(emoji, (counts.get(emoji) ?? 0) + count);
  }

  /** Forgets one input's reactions, or every input's with `null`. */
  clear(input: string | null): void {
    if (input === null) {
      this.inputs.clear();
    } else {
      this.inputs.delete(input);
    }
  }

  totals(): ReactionTotals {
    return Object.fromEntries(
      Array.from(this.inputs, ([input, counts]) => [input, Object.fromEntries(counts)]),
    );
  }
}
