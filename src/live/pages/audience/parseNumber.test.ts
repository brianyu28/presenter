import { formatForTyping, getNumberFormat, parseNumber } from "./parseNumber";

const read = (typed: string, language: string) => parseNumber(typed, getNumberFormat(language));

describe("parseNumber", () => {
  it.each([
    ["1.5", 1.5],
    ["1,5", 1.5],
    ["-0,25", -0.25],
    ["−3", -3],
    ["1.234,5", 1234.5],
    ["1,234.5", 1234.5],
    ["1,234,567", 1234567],
    ["1.234.567", 1234567],
    ["12,34,567", 1234567],
    ["0,125", 0.125],
    ["1,2345", 1.2345],
    [",5", 0.5],
    ["5.", 5],
    ["1 234", 1234],
    ["٣٫٥", 3.5],
  ])("reads %s the same in any language", (typed, expected) => {
    for (const language of ["en-US", "de-DE", "fr-FR", "ar-EG"]) {
      expect(read(typed, language)).toBe(expected);
    }
  });

  it("groups by three only with the language's own separator", () => {
    expect(read("1,234", "en-US")).toBe(1234);
    expect(read("1.234", "en-US")).toBe(1.234);
    expect(read("1.234", "de-DE")).toBe(1234);
    expect(read("1,234", "de-DE")).toBe(1.234);
  });

  it.each(["", ".", "-", "abc", "1.2.3", "1,2.3,4", "1,23,4"])("doesn't read %p", (typed) => {
    expect(read(typed, "en-US")).toBeNull();
  });

  it("reads back what it's given to edit", () => {
    for (const language of ["en-US", "de-DE", "fr-FR", "ar-EG"]) {
      for (const value of [1.5, -0.001, 1234, 1.234, 1234567.891]) {
        expect(read(formatForTyping(value, language), language)).toBe(value);
      }
    }
  });
});
