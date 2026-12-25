import { Color, type UnitSlideAnimation } from "presenter";

import { type Block, type BlockProps } from "./block";
import { Code } from "./Code";
import { DEFAULT_TERMINAL_THEME } from "./defaults";
import { rowsText } from "./document";
import { Terminal } from "./terminal/Terminal";

const V1 = `
  def main():
      print(first, second)

  def helper():
      return "😀"
`;
const V2 = `
  def helper():
      return "😁 é"

  def main(name):
      print(second, first)
      main("🎉")
`;
const dedented = (code: string) => code.replace(/^\n|\n$/g, "").replace(/^ {2}/gm, "");

/** The text that a block has after animations play. */
function textAfter(animations: readonly UnitSlideAnimation[], group: Block): string {
  const text = animations.reduce<BlockProps["text"]>(
    (last, animation) => (animation as { props?: Partial<BlockProps> }).props?.text ?? last,
    group.text,
  );
  return rowsText(text.rows.map(({ row }) => row));
}

describe("Code", () => {
  test.each(["type", "morph"] as const)("ends an edit as the next version, to %s", (transition) => {
    const code = Code(V1);
    const there = code.to(V2, { transition });
    expect(textAfter(there, code.group)).toBe(dedented(V2));
    expect(textAfter(code.to(V1, { transition }), code.group)).toBe(dedented(V1));
  });

  test("types all of an edit that adds lines in front of a line's own text", () => {
    const code = Code("render(app)");
    const next = "const app = create()\nawait render(app)";
    expect(textAfter(code.to(next), code.group)).toBe(next);
  });

  test("finds and edits code as it is after the edits before", () => {
    const code = Code("a = 1\nb = 2");
    code.insert("🎉 = 0", { beforeLine: 1 });
    code.move({ line: 3 }, { beforeLine: 1 });
    code.replace({ text: "1", in: { line: 3 } }, "10");
    code.remove({ line: 2 });
    expect(code.code).toBe("b = 2\na = 10");
  });

  test("keeps the focus on code whose ends are edited, until all of it is deleted", () => {
    const code = Code("total = 0\nprint(total)");
    const spotsAfter = (edit: () => unknown) => {
      edit();
      const [animation] = code.addFocus({ line: code.code.split("\n").length });
      return (animation as { props: Partial<BlockProps> }).props.focus!.spots.length - 1;
    };
    code.focus({ line: 1 });
    expect(spotsAfter(() => code.to("count = 1\nprint(total)"))).toBe(1);
    expect(spotsAfter(() => code.unfocus())).toBe(0);
    code.focus({ line: 1 });
    expect(spotsAfter(() => code.remove({ line: 1 }))).toBe(0);
  });
});

describe("Terminal", () => {
  test("keeps the screen and the command being typed", () => {
    const terminal = Terminal();
    terminal.run("echo 🎉", "🎉");
    terminal.type("git log");
    terminal.edit("git log -5");
    expect(terminal.text).toBe("$ echo 🎉\n🎉\n$ git log -5");
    expect(terminal.input).toBe("git log -5");
  });

  test("takes its colors from its theme, then its own", () => {
    const green = Color(1, 2, 3);
    const { colors } = DEFAULT_TERMINAL_THEME;
    const theme = { ...DEFAULT_TERMINAL_THEME, colors: { ...colors, green, brightRed: green } };
    const { text } = Terminal({ theme, text: "\u001b[91mbright" }).group;
    expect(text.rows.map(({ row }) => row.chars[0]!.color)).toEqual([green, green]);
  });
});
