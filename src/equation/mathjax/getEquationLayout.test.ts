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
});
