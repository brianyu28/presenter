import { TextUnit } from "../../../../types/TextUnit";
import { wrapTextUnits } from "./wrapTextUnits";

/** Wraps text where every character is one pixel wide. */
function wrap(content: string | TextUnit[], width: number) {
  const units = typeof content === "string" ? [TextUnit(content)] : content;
  return wrapTextUnits(units, width, (line) =>
    line.reduce((total, unit) => total + unit.text.length, 0),
  );
}

function getLines(content: string | TextUnit[], width: number): string[] {
  return wrap(content, width).map(({ units }) => units.map((unit) => unit.text).join(""));
}

describe("wrapTextUnits", () => {
  test("wraps between words", () => {
    expect(getLines("one two three", 7)).toEqual(["one two", "three"]);
    expect(getLines("one two three", 13)).toEqual(["one two three"]);
  });

  test("counts every character, including spaces where lines wrap", () => {
    const text = "some  words that wrap ";
    const count = wrap(text, 6).reduce(
      (total, { trailingSpaces, units }) =>
        total + trailingSpaces + units.reduce((sum, unit) => sum + unit.text.length, 0),
      0,
    );
    expect(count).toBe(text.length);
  });

  test("keeps the style of each unit without splitting words between units", () => {
    const units = [TextUnit("a b"), TextUnit("old", { fontWeight: 700 }), TextUnit(" c")];
    expect(wrap(units, 5).map((line) => line.units)).toEqual([
      [{ text: "a" }],
      [{ text: "b" }, { fontWeight: 700, text: "old" }],
      [{ text: "c" }],
    ]);
  });

  test("splits words that don't fit on a line, even without any space", () => {
    expect(getLines("a abcdefg b", 3)).toEqual(["a", "abc", "def", "g b"]);
    expect(getLines("ab", 0)).toEqual(["a", "b"]);
  });

  test("wraps after hyphens and between Japanese characters", () => {
    expect(getLines("well-known -5", 6)).toEqual(["well-", "known", "-5"]);
    expect(getLines("日本語です。", 5)).toEqual(["日本語で", "す。"]);
  });
});
