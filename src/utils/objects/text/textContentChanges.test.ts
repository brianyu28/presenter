import { retypeTextContent } from "./textContentChanges";

test("retyping keeps what both texts start with, and types and erases emoji whole", () => {
  const steps = Array.from({ length: 21 }, (_, step) => step / 20).map((proportion) =>
    retypeTextContent("👍🏽 A 🎉", "👍🏽 A 🎊!", proportion),
  );

  expect(Array.from(new Set(steps))).toEqual(["👍🏽 A 🎉", "👍🏽 A ", "👍🏽 A 🎊", "👍🏽 A 🎊!"]);
});
