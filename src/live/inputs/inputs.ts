import { roundToStep } from "../protocol/inputs";
import { LiveResponse, sortQuestions } from "../protocol/log";
import { RECENT_REACTIONS_WINDOW } from "../values/liveStore";
import { LiveData, LiveValue } from "../values/LiveValue";
import {
  CommonValues,
  commonValues,
  createInput,
  InputOptions,
  LiveInput,
  sampleResponses,
} from "./LiveInput";

/** A summary of a list of numbers. */
export interface NumberStats {
  readonly count: number;
  /** `null` when there are no numbers. */
  readonly mean: number | null;
  readonly median: number | null;
  readonly min: number | null;
  readonly max: number | null;
}

/** One bar of a histogram: how many numbers are from `start` up to `end`. */
export interface HistogramBin {
  readonly start: number;
  readonly end: number;
  readonly count: number;
}

// Choice

export interface ChoiceOptions<O extends string = string> extends InputOptions {
  readonly options: readonly O[];
  /** Lets each viewer pick several options. */
  readonly multiple?: boolean;
  /** How many picked each option, in sample data. */
  readonly sample?: Readonly<Partial<Record<NoInfer<O>, number>>>;
}

export interface ChoiceValues<O extends string = string> extends CommonValues<O | readonly O[]> {
  /** How many picked each option, including options nobody picked. */
  readonly counts: LiveValue<Readonly<Record<O, number>>>;
  /** What fraction of viewers picked each option, from 0 to 1. */
  readonly shares: LiveValue<Readonly<Record<O, number>>>;
  /** The most picked option, or `null` if there's no answer yet or a tie for first. */
  readonly leader: LiveValue<O | null>;
}

export type Choice<O extends string = string> = LiveInput & ChoiceValues<O>;

/** A poll: viewers pick an option, or several with `multiple`. */
export function Choice<const O extends string>(id: string, options: ChoiceOptions<O>): Choice<O> {
  const { options: choices, multiple = false, sample = {} } = options;
  return createInput(
    id,
    options,
    { kind: "choice", options: choices, multiple },
    () =>
      sampleResponses(
        Object.entries<number>(sample as Record<O, number>).flatMap(([option, count]) =>
          Array.from({ length: Math.max(0, Math.round(count)) }, () =>
            multiple ? [option] : option,
          ),
        ),
      ),
    (responses) => {
      const counts = LiveValue((data) => {
        const result = new Map<unknown, number>(choices.map((option) => [option, 0]));
        for (const { value } of responses(data)) {
          for (const option of Array.isArray(value) ? value : [value]) {
            const count = result.get(option);
            if (count !== undefined) {
              result.set(option, count + 1);
            }
          }
        }
        return Object.fromEntries(result) as Record<O, number>;
      });
      const { count, ...common } = commonValues<O | readonly O[]>(responses);
      return {
        ...common,
        count,
        counts,
        shares: LiveValue.combine(
          [counts, count],
          (counts, total) =>
            Object.fromEntries(
              choices.map((option) => [option, total === 0 ? 0 : counts[option] / total]),
            ) as Record<O, number>,
        ),
        leader: counts.map((counts) => {
          const [first, second] = [...choices].sort((a, b) => counts[b] - counts[a]);
          const isTied = second !== undefined && counts[second] === counts[first!];
          return first === undefined || counts[first] === 0 || isTied ? null : first;
        }),
      };
    },
  );
}

// NumberInput

export interface NumberInputOptions extends InputOptions {
  readonly min?: number;
  readonly max?: number;
  /** Answers are rounded to a multiple of this, like 1 for whole numbers. */
  readonly step?: number;
  /** A hint shown in the empty field. */
  readonly placeholder?: string;
  /** The numbers in sample data. */
  readonly sample?: readonly number[];
}

export interface NumberValues extends CommonValues<number>, NumberLiveStats {}

interface NumberLiveStats {
  /** The numbers, oldest first. */
  readonly values: LiveValue<readonly number[]>;
  readonly mean: LiveValue<number | null>;
  readonly median: LiveValue<number | null>;
  readonly min: LiveValue<number | null>;
  readonly max: LiveValue<number | null>;
  readonly stats: LiveValue<NumberStats>;
  /**
   * Counts the numbers in equal ranges, for a histogram. Give how many ranges, and optionally
   * where they start and end; they otherwise span the input's `min` and `max`, or the numbers.
   */
  histogram(
    bins: number,
    range?: { readonly min: number; readonly max: number },
  ): LiveValue<readonly HistogramBin[]>;
}

export type NumberInput = LiveInput & NumberValues;

/** Viewers type a number, like a guess. */
export function NumberInput(id: string, options: NumberInputOptions = {}): NumberInput {
  const { min = null, max = null, step = null, placeholder = null, sample = [] } = options;
  return createInput(
    id,
    options,
    { kind: "number", min, max, step, placeholder },
    () => sampleResponses(sample),
    (responses) => ({
      ...commonValues<number>(responses),
      ...numberStats(responses, min, max),
    }),
  );
}

// Scale

export interface ScaleOptions extends InputOptions {
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** Labels for the two ends, like `["Disagree", "Agree"]`. */
  readonly labels?: readonly [string, string];
  /** The numbers in sample data. */
  readonly sample?: readonly number[];
}

export interface ScaleValues extends NumberValues {
  /** How many picked each point on the scale, from `min` to `max`. */
  readonly distribution: LiveValue<readonly { readonly value: number; readonly count: number }[]>;
}

export type Scale = LiveInput & ScaleValues;

/** Viewers pick a number on a slider, like from 1 to 5. */
export function Scale(id: string, options: ScaleOptions = {}): Scale {
  const { min = 1, max = 5, step = 1, labels = null, sample = [] } = options;
  return createInput(
    id,
    options,
    { kind: "scale", min, max, step, labels },
    () => sampleResponses(sample),
    (responses) => ({
      ...commonValues<number>(responses),
      ...numberStats(responses, min, max),
      distribution: LiveValue((data) => {
        const counts = new Map<number, number>();
        const points = Math.min(1000, Math.floor((max - min) / step + 1e-9) + 1);
        for (let i = 0; i < points; i++) {
          counts.set(roundToStep(min + i * step, step, min), 0);
        }
        for (const value of numbers(responses(data))) {
          const point = roundToStep(value, step, min);
          counts.set(point, (counts.get(point) ?? 0) + 1);
        }
        return Array.from(counts, ([value, count]) => ({ value, count }));
      }),
    }),
  );
}

// TextInput

export interface TextInputOptions extends InputOptions {
  /** Longest answer, in characters. */
  readonly maxLength?: number;
  readonly placeholder?: string;
  /** Answers stay off the slides until the presenter approves them on the remote. */
  readonly moderated?: boolean;
  /**
   * How many answers can be featured at once, from the remote or navigator. Featuring another
   * one stops featuring the oldest. Defaults to 1.
   */
  readonly maxFeatured?: number;
  /** The answers in sample data, as text or with a name and whether they're featured. */
  readonly sample?: readonly (string | SampleText)[];
}

/** An answer or question in sample data. */
export interface SampleText {
  readonly text: string;
  readonly name?: string;
  readonly featured?: boolean;
}

export interface TextValues extends CommonValues<string> {
  /** The answers' text, oldest first. With `moderated`, only approved answers are included. */
  readonly texts: LiveValue<readonly string[]>;
  /** The answers the presenter featured, in the order they were featured, for slides to show. */
  readonly featured: LiveValue<readonly LiveResponse<string>[]>;
  /** The most common words across the answers, most common first, for a word cloud. */
  readonly wordCounts: LiveValue<readonly { readonly word: string; readonly count: number }[]>;
}

export type TextInput = LiveInput & TextValues;

/** Viewers type a short answer. */
export function TextInput(id: string, options: TextInputOptions = {}): TextInput {
  const {
    maxLength = 200,
    placeholder = null,
    moderated = false,
    maxFeatured = 1,
    sample = [],
  } = options;
  return createInput(
    id,
    options,
    { kind: "text", maxLength, placeholder, moderated, maxFeatured },
    () => sampleTexts(sample),
    (allResponses) => {
      const responses = (data: LiveData) => shown(allResponses(data), moderated);
      return {
        ...commonValues<string>(responses),
        texts: LiveValue((data) => responses(data).map((response) => String(response.value))),
        featured: LiveValue((data) => featured(responses(data), maxFeatured)),
        wordCounts: LiveValue((data) => countWords(responses(data).map((r) => String(r.value)))),
      };
    },
  );
}

// Questions

export interface QuestionsOptions extends Omit<InputOptions, "allowMultiple"> {
  /** Viewers see and upvote each other's questions. Otherwise only the presenter sees them. */
  readonly public?: boolean;
  /** Questions stay hidden until the presenter approves them on the remote. */
  readonly moderated?: boolean;
  /** Longest question, in characters. */
  readonly maxLength?: number;
  /**
   * How many questions can be featured at once, from the remote or navigator. Featuring another
   * one stops featuring the oldest. Defaults to 1.
   */
  readonly maxFeatured?: number;
  /** Questions in sample data, as text or with a name, votes, and whether they're answered or featured. */
  readonly sample?: readonly (
    string | (SampleText & { readonly votes?: number; readonly answered?: boolean })
  )[];
}

/** A question from the audience. */
export interface LiveQuestion {
  readonly id: number;
  readonly text: string;
  readonly votes: number;
  readonly answered: boolean;
  readonly name: string | null;
}

export interface QuestionsValues extends CommonValues<string> {
  /** The questions, unanswered first, then most upvoted. With `moderated`, only approved ones. */
  readonly questions: LiveValue<readonly LiveQuestion[]>;
  /** The questions not yet marked as answered. */
  readonly unanswered: LiveValue<readonly LiveQuestion[]>;
  /** The most upvoted unanswered questions. */
  top(count: number): LiveValue<readonly LiveQuestion[]>;
  /** The questions the presenter featured, in the order they were featured, for slides to show. */
  readonly featured: LiveValue<readonly LiveResponse<string>[]>;
}

export type Questions = LiveInput & QuestionsValues;

/** Viewers ask questions, and upvote each other's if `public`. */
export function Questions(id: string, options: QuestionsOptions = {}): Questions {
  const {
    public: isPublic = true,
    moderated = false,
    maxLength = 280,
    maxFeatured = 1,
    sample = [],
  } = options;
  return createInput(
    id,
    options,
    { kind: "questions", maxLength, moderated, public: isPublic, maxFeatured },
    () =>
      sampleTexts(sample).map((response, index) => {
        const question = sample[index];
        return typeof question === "object"
          ? { ...response, votes: question.votes ?? 0, answered: question.answered ?? false }
          : response;
      }),
    (allResponses) => {
      const responses = (data: LiveData) => shown(allResponses(data), moderated);
      const questions = LiveValue((data): readonly LiveQuestion[] =>
        sortQuestions(
          responses(data).map((response) => ({
            id: response.id,
            text: String(response.value),
            votes: response.votes,
            answered: response.answered,
            name: response.name,
          })),
        ),
      );
      const unanswered = questions.map((all) => all.filter(({ answered }) => !answered));
      return {
        ...commonValues<string>(responses),
        questions,
        unanswered,
        top: (count: number) => unanswered.map((all) => all.slice(0, count)),
        featured: LiveValue((data) => featured(responses(data), maxFeatured)),
      };
    },
  );
}

// Reactions

export const DEFAULT_REACTIONS = ["👏", "❤️", "😂", "😮", "🤔", "👍"] as const;

export interface ReactionsOptions extends Omit<InputOptions, "allowMultiple"> {
  /** The reactions to offer. */
  readonly emoji?: readonly string[];
  /** Viewers see each other's reactions float up on their phones. */
  readonly public?: boolean;
  /** Reactions float up over the slides on the presenter's screen. On by default. */
  readonly overlay?: boolean;
  /** How many of each reaction there are, in sample data. */
  readonly sample?: Readonly<Record<string, number>>;
}

export interface ReactionsValues {
  /** How many of each reaction arrived in the last 10 seconds, for every reaction offered. */
  readonly recent: LiveValue<Readonly<Record<string, number>>>;
  /** How many of each reaction arrived in all. */
  readonly totals: LiveValue<Readonly<Record<string, number>>>;
  /** The reactions from the last 10 seconds, oldest first. */
  readonly feed: LiveValue<
    readonly { readonly emoji: string; readonly name: string | null; readonly time: number }[]
  >;
}

export type Reactions = LiveInput & ReactionsValues;

/** Viewers tap emoji to react, which float up over the slides. */
export function Reactions(id: string, options: ReactionsOptions = {}): Reactions {
  const {
    emoji = DEFAULT_REACTIONS,
    public: isPublic = false,
    overlay = true,
    sample = {},
  } = options;
  const zeros = () => Object.fromEntries(emoji.map((e) => [e, 0])) as Record<string, number>;
  return createInput(
    id,
    options,
    { kind: "reactions", emoji, public: isPublic },
    () => [],
    () => ({
      recent: LiveValue((data) => {
        if (data.isSample) {
          return { ...zeros(), ...sample };
        }
        const counts = zeros();
        for (const event of data.reactions(id, data.time - RECENT_REACTIONS_WINDOW)) {
          counts[event.emoji] = (counts[event.emoji] ?? 0) + 1;
        }
        return counts;
      }),
      totals: LiveValue((data) => ({
        ...zeros(),
        ...(data.isSample ? sample : data.reactionTotals(id)),
      })),
      feed: LiveValue((data) =>
        data.isSample
          ? []
          : data
              .reactions(id, data.time - RECENT_REACTIONS_WINDOW)
              .map(({ emoji: reaction, name, time }) => ({ emoji: reaction, name, time })),
      ),
    }),
    overlay,
  );
}

// Helpers

function numbers(responses: readonly LiveResponse[]): number[] {
  return responses
    .map((response) => response.value)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
}

function numberStats(
  responses: (data: LiveData) => readonly LiveResponse[],
  min: number | null,
  max: number | null,
): NumberLiveStats {
  const values = (data: LiveData) => numbers(responses(data));
  const stats = LiveValue((data) => getStats(values(data)));
  return {
    values: LiveValue(values),
    mean: stats.map(({ mean }) => mean),
    median: stats.map(({ median }) => median),
    min: stats.map(({ min }) => min),
    max: stats.map(({ max }) => max),
    stats,
    histogram: (bins, range) =>
      LiveValue((data) => histogram(values(data), bins, range?.min ?? min, range?.max ?? max)),
  };
}

/** Returns a summary of numbers. */
export function getStats(values: readonly number[]): NumberStats {
  if (values.length === 0) {
    return { count: 0, mean: null, median: null, min: null, max: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    count: values.length,
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    median: sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2,
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
  };
}

function histogram(
  values: readonly number[],
  bins: number,
  min: number | null,
  max: number | null,
): HistogramBin[] {
  const count = Math.max(1, Math.round(bins));
  const start = min ?? (values.length > 0 ? Math.min(...values) : 0);
  let end = max ?? (values.length > 0 ? Math.max(...values) : 1);
  if (end <= start) {
    end = start + 1;
  }
  const width = (end - start) / count;
  const result = Array.from({ length: count }, (_, i) => ({
    start: start + i * width,
    end: start + (i + 1) * width,
    count: 0,
  }));
  for (const value of values) {
    if (value < start || value > end) {
      continue;
    }
    const index = Math.min(count - 1, Math.floor((value - start) / width));
    result[index]!.count += 1;
  }
  return result;
}

/** The latest featured responses, in the order they were featured. */
function featured(responses: readonly LiveResponse[], max: number): LiveResponse<string>[] {
  return (responses as readonly LiveResponse<string>[])
    .filter((response) => response.featuredAt !== null)
    .sort((a, b) => b.featuredAt! - a.featuredAt!)
    .slice(0, Math.max(0, max))
    .reverse();
}

/** Sample responses from text, with names and featuring where given. */
function sampleTexts(sample: readonly (string | SampleText)[]): LiveResponse[] {
  return sampleResponses(sample.map((item) => (typeof item === "string" ? item : item.text))).map(
    (response, index) => {
      const item = sample[index];
      return typeof item === "object"
        ? { ...response, name: item.name ?? null, featuredAt: item.featured ? index + 1 : null }
        : response;
    },
  );
}

/** Responses that slides show: with moderation, approved ones; otherwise, all but hidden ones. */
function shown(responses: readonly LiveResponse[], moderated: boolean): readonly LiveResponse[] {
  return responses.filter((response) =>
    moderated ? response.approved === true : response.approved !== false,
  );
}

const STOP_WORDS = new Set(
  "a an and are as at be but by for from has have i in is it its my of on or so that the this to was we were with you your our they them their it's i'm not no do did does can will just".split(
    " ",
  ),
);

function countWords(texts: readonly string[]): { word: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const text of texts) {
    // Count each word once per answer, so one long answer doesn't dominate
    const words = new Set(
      text
        .toLowerCase()
        .split(/[^\p{L}\p{N}'-]+/u)
        .map((word) => word.replace(/^['-]+|['-]+$/g, ""))
        .filter((word) => word.length > 1 && !STOP_WORDS.has(word)),
    );
    for (const word of words) {
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  return Array.from(counts, ([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : 1))
    .slice(0, 50);
}
