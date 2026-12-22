import { MatchablePart, matchEquationParts } from "./matchEquationParts";

/**
 * Reads parts like `x 2^0 n<key`: a name, the index of what it's attached to, and its key. Using a
 * key again in parts that aren't next to each other counts as another use.
 */
function parts(text: string): MatchablePart[] {
  const useByKey = new Map<string, number>();
  let previousKey: string | null = null;
  return text.split(" ").map((part) => {
    const [, name, base, key = null] = /^([^^<]+)(?:\^(\d+))?(?:<(\w+))?$/.exec(part)!;
    if (key !== null && key !== previousKey) {
      useByKey.set(key, (useByKey.get(key) ?? -1) + 1);
    }
    previousKey = key;
    return {
      name: name!,
      base: base === undefined ? null : Number(base),
      keys: key === null ? [] : [{ name: key, use: useByKey.get(key)! }],
      scale: base === undefined ? 1 : 0.7,
    };
  });
}

function match(from: string, to: string) {
  const { pairs, replacements } = matchEquationParts(parts(from), parts(to));
  return { pairs: pairs.map((pair) => pair.join("-")).sort(), replacements };
}

describe("matchEquationParts", () => {
  test("moves a term with its exponent across the equation", () => {
    // a² + b² = c² to a² = c² − b²
    const { pairs } = match("a 2^0 + b 2^3 = c 2^6", "a 2^0 = c 2^3 - b 2^6");
    expect(pairs).toEqual(["0-0", "1-1", "3-6", "4-7", "5-2", "6-3", "7-4"]);
  });

  test("doesn't move an exponent from one letter to another", () => {
    expect(match("a 2^0 + b", "a + b 2^2").pairs).toEqual(["0-0", "2-1", "3-2"]);
  });

  test("copies and merges only parts with a key", () => {
    // x(a + b) to xa + xb
    expect(match("x<x ( a + b )", "x<x a + x<x b").pairs).toEqual([
      "0-0",
      "0-3",
      "2-1",
      "3-2",
      "4-4",
    ]);
    expect(match("x<x a + x<x b", "x<x ( a + b )").pairs).toEqual([
      "0-0",
      "1-2",
      "2-3",
      "3-0",
      "4-4",
    ]);
    expect(match("x ( a + b )", "x a + x b").pairs).toHaveLength(4);
  });

  test("lets a key take an exponent from its letter, and leaves the letter in place", () => {
    // d/dx xⁿ to nxⁿ⁻¹, where the x could also be the one in dx
    const { pairs } = match("d d x x n^3<n", "n<n x n^1<n - 1");
    expect(pairs).toEqual(["3-1", "4-0", "4-2"]);
  });

  test("replaces parts with the same key that are different", () => {
    expect(match("2 + 3<n = 5", "2 + 4<n = 6")).toEqual({
      pairs: ["0-0", "1-1", "3-3"],
      replacements: [{ from: [2], to: [2] }],
    });
    // The exponent stays when x² becomes (3)²
    expect(match("x<x 2^0", "(<x 3<x )<x 2^2").pairs).toEqual(["1-3"]);
  });
});
