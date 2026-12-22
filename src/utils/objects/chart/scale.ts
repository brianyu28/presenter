import { NumberFormat } from "../../../types/NumberFormat";
import { formatNumber } from "../text/formatNumber";
import { clampUnit, lerp } from "./math";
import { formatDate, getGivenTimeStep, getTimeStep, getTimeTicks } from "./timeSteps";

/** How an axis places values. On a "percent" axis, they're placed by their share of a total. */
export type ScaleType = "linear" | "log" | "time" | "percent";

/** The data that an axis has to fit. */
export interface Extent {
  readonly low: number;
  readonly high: number;
  /** The smallest value above zero, for a log axis. */
  readonly lowPositive: number;
  /** Whether every value is a whole number, like a count, so steps should be too. */
  readonly isWhole: boolean;
}

export interface AxisTick {
  readonly value: number;
  readonly label: string;
}

/** An axis that isn't changing: where it starts and ends, and its steps. */
export interface AxisRange {
  readonly type: ScaleType;
  readonly min: number;
  readonly max: number;
  readonly ticks: readonly AxisTick[];
}

export interface AxisOptions {
  readonly type: ScaleType;
  readonly extent: Extent | null;
  readonly min: number | null;
  readonly max: number | null;
  readonly step: number | null;
  readonly format: NumberFormat | Intl.DateTimeFormatOptions | ((value: number) => string) | null;
  /** Whether the axis has to reach zero. */
  readonly hasZero: boolean;
  /** Whether the axis ends on steps, rather than where the data does. */
  readonly isRounded: boolean;
  /** About how many steps there's room for. */
  readonly steps: number;
  /** The time that steps of days are counted from, so that they fall on the data. */
  readonly firstTime: number | null;
  /** Whether times are dates in UTC, rather than times where the presentation is shown. */
  readonly isUtc: boolean;
  /** Whether numbers under 10,000 are written plainly, for numbers that might be years. */
  readonly isPlain: boolean;
}

/** Steps can be off by a rounding error, like 0.1 + 0.2. */
const TOLERANCE = 1e-9;

/** Returns the smallest round step, like 1, 2, 5, 10 or 20, that goes into `span` up to `count` times. */
export function getRoundStep(span: number, count: number): number {
  if (!(span > 0)) {
    return 1;
  }
  const smallest = span / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(smallest));
  const multiple = [1, 2, 5].find((m) => m * power >= smallest * (1 - TOLERANCE)) ?? 10;
  return multiple * power;
}

export function getAxisRange(options: AxisOptions): AxisRange {
  switch (options.type) {
    case "linear":
      return getLinearRange(options);
    case "log":
      return getLogRange(options);
    case "time":
      return getTimeRange(options);
    case "percent":
      return getPercentRange(options);
  }
}

const EMPTY_EXTENT: Extent = { low: 0, high: 1, lowPositive: 1, isWhole: false };

function getLinearRange(options: AxisOptions): AxisRange {
  const { hasZero, isRounded, steps } = options;
  const extent = options.extent ?? EMPTY_EXTENT;
  let min = options.min ?? (hasZero ? Math.min(0, extent.low) : extent.low);
  let max = options.max ?? (hasZero ? Math.max(0, extent.high) : extent.high);
  if (!(max > min)) {
    // Every value is the same, so make room on whichever side can move
    if (options.max === null) {
      max = min + 1;
    } else {
      min = max - 1;
    }
  }
  const roundStep = getRoundStep(max - min, steps);
  const step =
    options.step !== null && options.step > 0
      ? options.step
      : extent.isWhole
        ? Math.max(1, roundStep)
        : roundStep;
  if (isRounded) {
    min = options.min ?? Math.floor(min / step + TOLERANCE) * step;
    max = options.max ?? Math.ceil(max / step - TOLERANCE) * step;
  }

  const values: number[] = [];
  const last = Math.floor(max / step + TOLERANCE);
  for (let i = Math.ceil(min / step - TOLERANCE); i <= last && values.length < 200; i++) {
    // Not -0, which would be written with a minus sign
    values.push(i === 0 ? 0 : i * step);
  }
  const isSmall = options.isPlain && values.every((value) => Math.abs(value) < 10_000);
  const write = getNumberWriter(options.format, getStepDecimals(step), !isSmall);
  return {
    type: "linear",
    min,
    max,
    ticks: values.map((value) => ({ value, label: write(value) })),
  };
}

function getPercentRange({ extent, steps }: AxisOptions): AxisRange {
  // Shares of totals always fill the axis, and negative ones go below zero
  const low = extent !== null && extent.low < 0 ? -1 : 0;
  const step = getRoundStep(1 - low, steps) >= 0.5 ? 0.5 : low < 0 ? 0.5 : 0.25;
  const ticks: AxisTick[] = [];
  for (let value = low; value <= 1 + TOLERANCE; value += step) {
    ticks.push({ value, label: formatNumber(value, { style: "percent" }) });
  }
  return { type: "percent", min: low, max: 1, ticks };
}

function getLogRange(options: AxisOptions): AxisRange {
  const extent = options.extent ?? EMPTY_EXTENT;
  const low = Number.isFinite(extent.lowPositive) ? extent.lowPositive : 1;
  const high = Math.max(low, extent.high);
  const isLong = Math.log10(high / low) > 2.5;
  // On a short axis, 2 and 5 are steps between powers of ten
  const multiples = isLong ? [1] : [1, 2, 5];
  const floorTo = (value: number) => {
    const power = 10 ** Math.floor(Math.log10(value) + TOLERANCE);
    return power * (multiples.filter((m) => m * power <= value * (1 + TOLERANCE)).at(-1) ?? 1);
  };
  const ceilTo = (value: number) => {
    const power = 10 ** Math.floor(Math.log10(value) + TOLERANCE);
    return power * ([...multiples, 10].find((m) => m * power >= value * (1 - TOLERANCE)) ?? 10);
  };
  const isValid = (value: number | null): value is number => value !== null && value > 0;
  // Bars that end on a step would have no height if the axis started there
  const start = floorTo(options.hasZero ? low * 0.999 : low);
  const min = isValid(options.min) ? options.min : start;
  let max = isValid(options.max) ? options.max : ceilTo(high);
  if (max <= min) {
    max = min * 10;
  }

  const write = getNumberWriter(
    options.format ?? { notation: "compact", maximumSignificantDigits: 3 },
    null,
  );
  const powers = Math.log10(max / min);
  const every = Math.max(1, Math.ceil(powers / 8));
  const ticks: AxisTick[] = [];
  const firstPower = Math.floor(Math.log10(min) + TOLERANCE);
  for (let power = firstPower; power <= Math.ceil(Math.log10(max)); power++) {
    if ((power - firstPower) % every !== 0) {
      continue;
    }
    for (const multiple of multiples) {
      const value = multiple * 10 ** power;
      if (value >= min * (1 - TOLERANCE) && value <= max * (1 + TOLERANCE)) {
        ticks.push({ value, label: write(value) });
      }
    }
  }
  return { type: "log", min, max, ticks };
}

function getTimeRange(options: AxisOptions): AxisRange {
  const extent = options.extent ?? { low: 0, high: 86_400_000 };
  const min = options.min ?? extent.low;
  let max = options.max ?? extent.high;
  if (max <= min) {
    max = min + 86_400_000;
  }
  const step =
    options.step !== null && options.step > 0
      ? getGivenTimeStep(options.step)
      : getTimeStep((max - min) / Math.max(1, options.steps));
  const { format } = options;
  const write =
    format === null
      ? null
      : typeof format === "function"
        ? format
        : (time: number) => formatDate(time, options.isUtc, format as Intl.DateTimeFormatOptions);
  return {
    type: "time",
    min,
    max,
    ticks: getTimeTicks(min, max, options.firstTime ?? min, step, options.isUtc, write),
  };
}

/** The number of decimal places that a step has, so that labels on its axis have as many. */
function getStepDecimals(step: number): number {
  for (let decimals = 0; decimals < 10; decimals++) {
    const scaled = step * 10 ** decimals;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-6 * scaled) {
      return decimals;
    }
  }
  return 10;
}

function getNumberWriter(
  format: AxisOptions["format"],
  decimals: number | null,
  useGrouping: boolean = true,
): (value: number) => string {
  if (typeof format === "function") {
    return format;
  }
  const numberFormat = (format ?? { useGrouping }) as NumberFormat;
  return (value) => formatNumber(value, numberFormat, decimals);
}

/** A step on an axis as it is now. */
export interface PlacedTick {
  /** How far along the axis the step is, from 0 to 1. */
  readonly at: number;
  readonly label: string;
  readonly opacity: number;
  /** Whether this is zero, which has a darker line. */
  readonly isZero: boolean;
}

/** An axis as it is now, which might be partway from one range to another. */
export interface Axis {
  /**
   * How far along the axis a value is, from 0 at its start to 1 at its end. Values outside its
   * range are outside those. `total` is what a value is a share of, on a percent axis.
   */
  readonly place: (value: number, total: number) => number;
  /** Where bars and areas start, from 0 to 1. */
  readonly baseline: number;
  readonly ticks: readonly PlacedTick[];
}

/** Returns how far along a range a value is, from 0 at its start to 1 at its end. */
export function placeInRange(
  range: Pick<AxisRange, "type" | "min" | "max">,
  value: number,
  total: number = 1,
): number {
  const { type, min, max } = range;
  if (type === "log") {
    // Zero and below are where bars start. Going further would take them infinitely far away.
    return value > 0 ? Math.log10(value / min) / Math.log10(max / min) : 0;
  }
  const placed = type === "percent" ? (total > 0 ? value / total : 0) : value;
  return (placed - min) / (max - min);
}

/**
 * Returns the axis partway from one range to another. Between ranges of the same type, its start
 * and end move, so steps slide along. Between types, like linear and log, each value moves from
 * where one puts it to where the other does.
 */
export function getAxis(from: AxisRange, to: AxisRange, progress: number): Axis {
  const getBaseline = (range: AxisRange) =>
    range.type === "linear" || range.type === "percent" ? clampUnit(placeInRange(range, 0)) : 0;

  if (from === to || progress >= 1) {
    return {
      place: (value, total) => placeInRange(to, value, total),
      baseline: getBaseline(to),
      ticks: to.ticks.map(({ value, label }) => ({
        at: placeInRange(to, value),
        label,
        opacity: 1,
        isZero: isZeroTick(to, value),
      })),
    };
  }

  if (from.type === to.type) {
    const blend = (a: number, b: number) =>
      to.type === "log" && a > 0 && b > 0
        ? 10 ** lerp(Math.log10(a), Math.log10(b), progress)
        : lerp(a, b, progress);
    const range = { ...to, min: blend(from.min, to.min), max: blend(from.max, to.max) };
    const place = (value: number) => placeInRange(range, value);
    return {
      place: (value, total) => placeInRange(range, value, total),
      baseline: getBaseline(range),
      ticks: blendTicks(from, to, progress, place, place),
    };
  }

  const isBlended = from.type !== "percent" && to.type !== "percent";
  const place = (value: number) =>
    lerp(placeInRange(from, value), placeInRange(to, value), progress);
  return {
    place: (value, total) =>
      lerp(placeInRange(from, value, total), placeInRange(to, value, total), progress),
    baseline: lerp(getBaseline(from), getBaseline(to), progress),
    ticks: isBlended
      ? blendTicks(from, to, progress, place, place)
      : blendTicks(
          from,
          to,
          progress,
          (value) => placeInRange(from, value),
          (value) => placeInRange(to, value),
        ),
  };
}

function isZeroTick(range: AxisRange, value: number): boolean {
  return value === 0 && range.type !== "time" && range.type !== "log";
}

/** Steps that both ranges have stay, and the rest fade out and in as they slide along. */
function blendTicks(
  from: AxisRange,
  to: AxisRange,
  progress: number,
  placeFrom: (value: number) => number,
  placeTo: (value: number) => number,
): PlacedTick[] {
  const getKey = (range: AxisRange, tick: AxisTick) =>
    `${range.type === "percent"} ${tick.value.toPrecision(12)} ${tick.label}`;
  const fromKeys = new Set(from.ticks.map((tick) => getKey(from, tick)));
  const toKeys = new Set(to.ticks.map((tick) => getKey(to, tick)));

  const placeTicks = (
    range: AxisRange,
    place: (value: number) => number,
    otherKeys: ReadonlySet<string>,
    amount: number,
  ): PlacedTick[] => {
    const places = range.ticks.map((tick) => place(tick.value));
    const spacing = places.length > 1 ? Math.abs(places[1]! - places[0]!) : 1;
    return range.ticks.flatMap((tick, i) => {
      const at = places[i]!;
      if (at < -1e-6 || at > 1 + 1e-6) {
        return [];
      }
      const isShared = otherKeys.has(getKey(range, tick));
      if (isShared && range === from) {
        // Drawn once, with the new ones
        return [];
      }
      // Steps come in from an end of the axis gradually, unless the axis is nearly at rest
      const fromEnd = clampUnit((Math.min(at, 1 - at) + 1e-6) / (spacing * 0.35));
      const opacity = isShared ? 1 : amount * lerp(fromEnd, 1, amount ** 4);
      return [{ at, label: tick.label, opacity, isZero: isZeroTick(range, tick.value) }];
    });
  };

  // Where labels would overlap, the old ones are mostly gone before the new ones appear
  const before = clampUnit(1 - progress * 1.6);
  const after = clampUnit(progress * 1.6 - 0.6);
  return [
    ...placeTicks(from, placeFrom, toKeys, before),
    ...placeTicks(to, placeTo, fromKeys, after),
  ].filter((tick) => tick.opacity > 0.01);
}
