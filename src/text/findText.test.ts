import { findText, TextTarget } from "./findText";

const text = "The monkey has a key, a golden key";

test.each<[TextTarget, string]>([
  ["golden", "golden"],
  [/gold\w+ key/, "golden key"],
  [{ text: "key", nth: 2 }, "key"],
  [{ text: "key", in: "golden key" }, "key"],
])("finds %p", (target, found) => {
  const { start, end } = findText(text, target);
  expect(text.slice(start, end)).toBe(found);
});

test("finds the place that's asked for, and asks which when it isn't clear", () => {
  expect(findText(text, { text: "key", nth: 1 }).start).toBe(17);
  expect(findText(text, { text: "key", in: "golden key" }).start).toBe(31);
  expect(() => findText(text, "key")).toThrow('"key" appears 2 times');
  expect(() => findText(text, "lock")).toThrow('Couldn\'t find "lock"');
});
