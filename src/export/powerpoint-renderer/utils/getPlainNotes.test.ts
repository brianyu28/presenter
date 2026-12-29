import { getPlainNotes } from "./getPlainNotes";

test("notes keep all of their text without Markdown's symbols", () => {
  const notes = `
    Lines that wrap
    are **one** paragraph.

    - First
      - Nested
    - [Docs](https://presenter.js.org)

    1994. Founded
    2001. Sold

    [click]: next <pause>
  `;
  expect(getPlainNotes(notes)).toBe(
    [
      "Lines that wrap are one paragraph.",
      "• First\n   • Nested\n• Docs (https://presenter.js.org)",
      "1994. Founded\n2001. Sold",
      "[click]: next <pause>",
    ].join("\n\n"),
  );
  // Indentation from the code around a second paragraph doesn't make it code
  expect(getPlainNotes("One\n\n        Two *three*")).toBe("One\n\nTwo three");
});
