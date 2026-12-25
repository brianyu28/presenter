const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type TimeUnit = "second" | "minute" | "hour" | "day" | "month" | "year";

export interface TimeStep {
  readonly unit: TimeUnit;
  readonly count: number;
  /** About how long the step is, in milliseconds */
  readonly length: number;
}

const getSteps = (unit: TimeUnit, length: number, counts: readonly number[]): TimeStep[] =>
  counts.map((count) => ({ unit, count, length: count * length }));

/** The steps that a time axis can have, from a second to a century. */
const TIME_STEPS: readonly TimeStep[] = [
  ...getSteps("second", SECOND, [1, 5, 15, 30]),
  ...getSteps("minute", MINUTE, [1, 5, 15, 30]),
  ...getSteps("hour", HOUR, [1, 3, 6, 12]),
  ...getSteps("day", DAY, [1, 2, 7, 14]),
  ...getSteps("month", 30.4 * DAY, [1, 2, 3, 6]),
  ...getSteps("year", 365.25 * DAY, [1, 2, 5, 10, 20, 50, 100]),
];

/** Returns the shortest step that's at least as long as `length`, in milliseconds. */
export function getTimeStep(length: number): TimeStep {
  return TIME_STEPS.find((step) => step.length >= length * 0.98) ?? TIME_STEPS.at(-1)!;
}

/** Returns the next step that's shorter than `step`, or `null` if it's the shortest there is. */
export function getShorterTimeStep(step: TimeStep): TimeStep | null {
  const index = TIME_STEPS.findIndex(
    ({ unit, count }) => unit === step.unit && count === step.count,
  );
  return TIME_STEPS[index - 1] ?? null;
}

/**
 * Returns the longest of a day, an hour and a minute that's no longer than `length`, in
 * milliseconds, or 0 if it's under a minute.
 */
export function getWholeTimeUnit(length: number): number {
  return [DAY, HOUR, MINUTE].find((unit) => length >= unit) ?? 0;
}

/** Returns a step of exactly `length`, in milliseconds, or of whole months or years if it's long. */
export function getGivenTimeStep(length: number): TimeStep {
  if (length >= 28 * DAY) {
    return getTimeStep(length);
  }
  if (length % DAY === 0) {
    return { unit: "day", count: length / DAY, length };
  }
  const unit = length % HOUR === 0 ? "hour" : length % MINUTE === 0 ? "minute" : "second";
  return { unit, count: 1, length };
}

/**
 * Whether a time is midnight in UTC, which is what `new Date("2026-01-31")` makes. Times like that
 * are meant as dates, so they're written as dates in UTC wherever the presentation is shown.
 */
export function isWholeUtcDay(time: number): boolean {
  return time % DAY === 0;
}

const DATE_FORMATS: Readonly<Record<TimeUnit, Intl.DateTimeFormatOptions>> = {
  second: { hour: "numeric", minute: "2-digit", second: "2-digit" },
  minute: { hour: "numeric", minute: "2-digit" },
  hour: { hour: "numeric", minute: "2-digit" },
  day: { month: "short", day: "numeric" },
  month: { month: "short" },
  year: { year: "numeric" },
};

export function formatDate(
  time: number,
  isUtc: boolean,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
): string {
  const zone = isUtc ? { timeZone: "UTC" } : {};
  return new Intl.DateTimeFormat("en-US", { ...zone, ...options }).format(new Date(time));
}

/**
 * Returns the steps on a time axis from `min` to `max`, on round times like the start of a month, or
 * a whole number of days from the day of `first`.
 */
export function getTimeTicks(
  min: number,
  max: number,
  first: number,
  { unit, count, length }: TimeStep,
  isUtc: boolean,
  format: ((time: number) => string) | null,
): { value: number; label: string }[] {
  const read = (time: number): [year: number, month: number, day: number] => {
    const date = new Date(time);
    return isUtc
      ? [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()]
      : [date.getFullYear(), date.getMonth(), date.getDate()];
  };
  const make = (year: number, month: number, day: number) =>
    isUtc ? Date.UTC(year, month, day) : new Date(year, month, day).getTime();

  // Steps are counted from somewhere round before the start: a year, a month or a day
  const isDays = unit === "day";
  const skipped = isDays ? Math.ceil(Math.max(0, first - min) / length) * count : 0;
  const [year, month, day] = read(isDays ? first : min);
  const getTime = (index: number): number => {
    switch (unit) {
      case "year":
        return make((Math.floor(year / count) + index) * count, 0, 1);
      case "month":
        return make(year, (Math.floor(month / count) + index) * count, 1);
      case "day":
        return make(year, month, day - skipped + index * count);
      default:
        return make(year, month, day) + index * length;
    }
  };

  const ticks: { value: number; label: string }[] = [];
  for (let index = 0; index < 100_000 && ticks.length < 100; index++) {
    const value = getTime(index);
    if (value > max) {
      break;
    }
    if (value < min) {
      continue;
    }
    // Months say which year they're in at the start of each year, and on the first step
    const isYearShown = unit === "month" && (read(value)[1] === 0 || ticks.length === 0);
    const options: Intl.DateTimeFormatOptions = isYearShown
      ? { month: "short", year: "numeric" }
      : DATE_FORMATS[unit];
    ticks.push({ value, label: format?.(value) ?? formatDate(value, isUtc, options) });
  }
  return ticks;
}
