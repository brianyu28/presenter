import type { HelperCall } from "../../runtime/runtime";
import { roundTo } from "../values";

/** A number that a helper should return, either directly or as a property of an object. */
export interface HelperTarget {
  readonly key: string | null;
  readonly value: number;
}

const MAX_STEPS = 8;
const MAX_DECIMAL_PLACES = 6;

/**
 * Finds arguments that make a helper function like `position(0.5, 0.5)` return certain numbers, by
 * calling it with different ones. Returns null if it can't, or if other results would change too.
 */
export function solveHelper(
  { call }: Pick<HelperCall, "call">,
  initialArgs: number[],
  targets: HelperTarget[],
  tolerance: number,
): number[] | null {
  const evaluate = (args: number[], key: string | null) => {
    const result = call(...args);
    const value = key === null ? result : (result as Record<string, unknown> | null)?.[key];
    return typeof value === "number" ? value : NaN;
  };
  const replaceArg = (args: number[], index: number, value: number) =>
    args.map((arg, i) => (i === index ? value : arg));

  let args = initialArgs;
  const solvedIndices = new Set<number>();

  for (const { key, value } of targets) {
    const getSlope = (index: number) => {
      const step = Math.max(Math.abs(args[index]!) * 0.01, 0.01);
      const moved = evaluate(replaceArg(args, index, args[index]! + step), key);
      return (moved - evaluate(args, key)) / step;
    };
    const slopes = args.map((_, index) => Math.abs(getSlope(index)));
    const index = slopes.indexOf(Math.max(...slopes));
    if (index === -1 || !(slopes[index]! > 0) || solvedIndices.has(index)) {
      return null;
    }
    solvedIndices.add(index);

    for (let step = 0; step < MAX_STEPS; step++) {
      const error = value - evaluate(args, key);
      if (Math.abs(error) < 1e-9) {
        break;
      }
      args = replaceArg(args, index, args[index]! + error / getSlope(index));
    }

    // Use a number that's as simple as possible
    for (let places = 0; places <= MAX_DECIMAL_PLACES; places++) {
      const rounded = replaceArg(args, index, roundTo(args[index]!, places));
      if (Math.abs(evaluate(rounded, key) - value) <= tolerance) {
        args = rounded;
        break;
      }
    }
    if (!(Math.abs(evaluate(args, key) - value) <= tolerance)) {
      return null;
    }
  }

  const targetKeys = new Set(targets.map(({ key }) => key));
  const initialResult = call(...initialArgs);
  const doOthersChange =
    typeof initialResult === "object" &&
    initialResult !== null &&
    Object.entries(initialResult).some(
      ([key, value]) =>
        !targetKeys.has(key) &&
        typeof value === "number" &&
        Math.abs(evaluate(args, key) - value) > 1e-6,
    );
  return doOthersChange ? null : args;
}
