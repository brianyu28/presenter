import { getEquationLayout, SvgReader } from "./getEquationLayout";

interface FakeNode {
  readonly kind: string;
  readonly attributes?: Record<string, string>;
  readonly children?: FakeNode[];
  readonly text?: string;
}

const reader: SvgReader<FakeNode> = {
  kind: (node) => node.kind,
  getAttribute: (node, name) => node.attributes?.[name],
  childNodes: (node) => node.children ?? [],
  textContent: (node) => node.text ?? "",
};

function node(kind: string, attributes: Record<string, string> = {}, children: FakeNode[] = []) {
  return { kind, attributes, children };
}

/** An equation like MathJax makes, which flips its y axis and colors everything in currentColor. */
function equation(...children: FakeNode[]): FakeNode {
  return node("svg", { viewBox: "0 -800 2000 1000" }, [
    node(
      "g",
      {
        stroke: "currentColor",
        fill: "currentColor",
        "stroke-width": "0",
        transform: "scale(1,-1)",
      },
      children,
    ),
  ]);
}

describe("getEquationLayout", () => {
  test("combines the transforms around each glyph", () => {
    const layout = getEquationLayout(
      reader,
      equation(node("g", { transform: "translate(100, 50)" }, [node("path", { d: "M0 0L1 1" })])),
    );

    expect(layout).toMatchObject({ left: 0, top: -800, width: 2000, height: 1000, error: null });
    expect(layout.shapes).toEqual([
      {
        transform: [1, 0, 0, -1, 100, -50],
        path: "M0 0L1 1",
        text: null,
        fill: "currentColor",
        stroke: null,
        strokeWidth: 0,
      },
    ]);
  });

  test("keeps colors from LaTeX and outlines boxes", () => {
    const layout = getEquationLayout(
      reader,
      equation(
        node("g", { fill: "red", stroke: "red" }, [node("path", { d: "M0 0" })]),
        node("rect", {
          x: "1",
          y: "2",
          width: "3",
          height: "4",
          fill: "none",
          "stroke-width": "5",
        }),
      ),
    );

    expect(layout.shapes.map(({ path, fill, stroke }) => ({ path, fill, stroke }))).toEqual([
      { path: "M0 0", fill: "red", stroke: null },
      { path: "M1 2H4V6H1Z", fill: null, stroke: "currentColor" },
    ]);
  });

  test("shows errors in red, without MathJax's background", () => {
    const layout = getEquationLayout(
      reader,
      equation(
        node("g", { "data-mml-node": "merror", "data-mjx-error": "Undefined control sequence" }, [
          node("rect", { "data-background": "true", width: "100", height: "100" }),
          node("g", {}, [
            {
              kind: "text",
              attributes: { "font-size": "884px", "data-variant": "italic" },
              text: "\\bad",
            },
          ]),
        ]),
      ),
    );

    expect(layout.error).toBe("Undefined control sequence");
    expect(layout.shapes).toHaveLength(1);
    expect(layout.shapes[0]).toMatchObject({
      text: { content: "\\bad", font: "italic 884px serif" },
      fill: "red",
    });
  });

  test("cuts off the stretched piece of a tall bracket, which is one part with its ends", () => {
    const stretched = {
      kind: "svg",
      attributes: { width: "800", height: "3000", y: "-1500", viewBox: "0 500 800 3000" },
      children: [node("path", { "data-c": "239C", d: "M0 0V400", transform: "scale(1,10)" })],
    };
    const { parts, shapes } = getEquationLayout(
      reader,
      equation(
        node("g", { "data-mml-node": "msup" }, [
          node("g", { "data-mml-node": "mo" }, [
            node("path", { "data-c": "239B", d: "M0 0" }),
            node("path", { "data-c": "239D", d: "M0 0" }),
            stretched,
          ]),
          node("g", { "data-mml-node": "mn", "data-presenter-keys": "n#7" }, [
            node("path", { "data-c": "32", d: "M0 0" }),
          ]),
        ]),
      ),
    );

    expect(parts).toEqual([
      { name: "28", shapes: [0, 1, 2], base: null, keys: [] },
      { name: "32", shapes: [3], base: 0, keys: [{ name: "n", use: 0 }] },
    ]);
    expect(shapes[2]).toMatchObject({
      transform: [1, 0, 0, -10, 0, 2000],
      clip: [0, 50, 800, 300],
    });
  });
});
