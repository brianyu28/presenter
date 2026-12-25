/**
 * @jest-environment node
 */
/// <reference types="jest" />
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

import type { Located } from "./ast";
import { copyItem, pasteItem } from "./clipboard";
import { ComponentCatalog } from "./ComponentCatalog";
import { Duplicator } from "./Duplicator";
import { ImportEditor } from "./ImportEditor";
import { findThemeGroups } from "./DeckTools";
import { ListEditor } from "./ListEditor";
import { SlideCode } from "./SlideCode";
import { SlideFiles } from "./SlideFiles";
import { SourceEditor } from "./SourceEditor";
import { SourceFiles } from "./SourceFiles";
import MagicString from "magic-string";

import { Change, ListItemType, TEXT_CONTENT, ContentInterpolatorName } from "../shared/protocol";
import { setContentInterpolator } from "./contentInterpolators";
import { traceProperties } from "./traceProperties";
import { getListCode, getListValue } from "./listOptions";
import { removeFromList } from "./listEdits";
import { removeUnused } from "./removeUnused";
import { findRenamableVariable, renameVariable } from "./renaming";
import { getCalleeName, getSiteId, SourceModule, SourceModules } from "./SourceModules";

async function load(modules: SourceModules, file: string, code: string): Promise<SourceModule> {
  await modules.instrument(file, code, true, async (source) =>
    source.startsWith(".") ? path.resolve(path.dirname(file), `${source}.ts`) : null,
  );
  return modules.getAll().find((module) => module.file === file)!;
}

/** Returns the first element of the list that has an element with this code. */
function findElement(module: SourceModule, code: string): Located {
  for (const list of module.lists) {
    for (const element of list.elements as Located[]) {
      if (module.code.slice(element.start, element.end) === code) {
        return element;
      }
    }
  }
  throw new Error(`There isn't an element ${code}.`);
}

describe("copying and pasting objects", () => {
  const slideCode = `import { Circle as Round, Slide } from "presenter";
import { Theme } from "../theme";

const SIZE = 5;
const circle = Round({ fill: Theme.BLUE, x: 10 });

export const A = Slide({ objects: [circle, Round({ x: SIZE })] });
`;

  it("imports what the code uses, with the names that the other file uses", async () => {
    const modules = new SourceModules();
    const from = await load(modules, "/project/src/slides/a.ts", slideCode);
    const to = await load(
      modules,
      "/project/src/b.ts",
      `import { Circle, Slide } from "presenter";\n\nexport const B = Slide({ objects: [] });\n`,
    );

    const clip = copyItem(from, findElement(from, "circle"));
    const imports: string[] = [];
    const text = pasteItem(to, clip, (source, name) => {
      imports.push(`${name} from ${source}`);
      return name;
    });

    expect(text).toBe("Circle({ fill: Theme.BLUE, x: 10 })");
    expect(imports.sort()).toEqual(["Circle from presenter", "Theme from ./theme"]);
  });

  it("refuses to paste code that uses names from its own file somewhere else", async () => {
    const modules = new SourceModules();
    const from = await load(modules, "/project/src/slides/a.ts", slideCode);
    const to = await load(modules, "/project/src/b.ts", `export const B = [];\n`);

    const clip = copyItem(from, findElement(from, "Round({ x: SIZE })"));
    expect(() => pasteItem(to, clip, (_, name) => name)).toThrow(/SIZE/);
    // The same file already imports Circle as Round
    expect(pasteItem(from, clip, () => "Round")).toBe("Round({ x: SIZE })");
  });
});

describe("adding code that uses names from presenter", () => {
  it("doesn't count a property like Theme.Color as a name that's taken", async () => {
    const modules = new SourceModules();
    const module = await load(
      modules,
      "/project/src/slides/a.ts",
      `import { Rectangle, Slide } from "presenter";
import { Theme } from "../theme";

const box = Rectangle({ fillColor: Theme.Color.PRIMARY });
export const A = Slide({ objects: [box] });
`,
    );
    const imports = new ImportEditor(module);
    expect(imports.addCode(["Color"], `Color("#ff8800")`)).toBe(`Color("#ff8800")`);
    const output = new MagicString(module.code);
    imports.apply(output);
    expect(output.toString()).toContain(`import { Color, Rectangle, Slide } from "presenter";`);
  });
});

describe("renaming an object's variable", () => {
  it("renames every use, but keeps the keys of shorthand properties", async () => {
    const modules = new SourceModules();
    const module = await load(
      modules,
      "/project/src/slides/a.ts",
      `import { Slide, Text } from "presenter";

const text = Text("Hi");
const other = (text: string) => text;

export const labels = { text };
export const A = Slide({ objects: [text], animations: [FadeIn(text)] });
`,
    );
    const element = findElement(module, "text");
    // Another `text` is declared, so the names could be mixed up
    expect(findRenamableVariable(module, element)).toBeNull();

    const renamable = await load(
      modules,
      "/project/src/slides/b.ts",
      `import { Slide, Text } from "presenter";

const text: Text = Text("Hi");

export const labels = { text };
export const B = Slide({ objects: [text], animations: [FadeIn(text)] });
`,
    );
    const found = findRenamableVariable(renamable, findElement(renamable, "text"))!;
    const output = new MagicString(renamable.code);
    expect(() => renameVariable(output, renamable, found, "Slide")).toThrow(/already used/);
    renameVariable(output, renamable, found, "greeting");
    expect(output.toString()).toContain(`const greeting: Text = Text("Hi");`);
    expect(output.toString()).toContain(`export const labels = { text: greeting };`);
    expect(output.toString()).toContain(`objects: [greeting], animations: [FadeIn(greeting)]`);
  });

  it("leaves alone properties, methods, and types that have the same name", async () => {
    const module = await load(
      new SourceModules(),
      "/project/src/slides/c.ts",
      `import { Slide, Text } from "presenter";

interface Labels { title: string }
const title = Text("Hi");
const labels = { title() { return 1; } };
const size = labels?.title;

export const C = Slide({ objects: [title] });
`,
    );
    const found = findRenamableVariable(module, findElement(module, "title"))!;
    const output = new MagicString(module.code);
    renameVariable(output, module, found, "heading");
    expect(output.toString()).toContain(`interface Labels { title: string }`);
    expect(output.toString()).toContain(`const heading = Text("Hi");`);
    expect(output.toString()).toContain(`{ title() { return 1; } }`);
    expect(output.toString()).toContain(`labels?.title;`);
    expect(output.toString()).toContain(`objects: [heading]`);
  });
});

describe("removing objects", () => {
  it("keeps a comment that's about the rest of the list", async () => {
    const module = await load(
      new SourceModules(),
      "/project/src/slides/a.ts",
      `export const objects = [
  // Shapes

  circle,
  box,
];
`,
    );
    const elements = module.lists[0]!.elements as Located[];
    const output = new MagicString(module.code);
    removeFromList(output, module.code, elements, [elements[0]!]);
    expect(output.toString()).toBe(`export const objects = [
  // Shapes

  box,
];
`);
  });

  it("removes what was only there for an object, but not what another slide uses", async () => {
    const module = await load(
      new SourceModules(),
      "/project/src/slides/a.ts",
      `import { Circle, FadeIn, Rectangle, Slide } from "presenter";

const circle = Circle({ radius: 10 });
const box = Rectangle({ width: 10 });

export const A = Slide({ objects: [circle, box], animations: [FadeIn(circle)] });
export const B = Slide({ objects: [box], animations: [FadeIn(box)] });
`,
    );
    const elements = module.lists[0]!.elements as Located[];
    const output = new MagicString(module.code);
    removeFromList(output, module.code, elements, elements);
    removeUnused(output, module, elements, { areObjects: true });
    expect(output.toString()).toBe(`import { FadeIn, Rectangle, Slide } from "presenter";

const box = Rectangle({ width: 10 });

export const A = Slide({ objects: [], animations: [] });
export const B = Slide({ objects: [box], animations: [FadeIn(box)] });
`);
  });
});

describe("editing lists", () => {
  const item: ListItemType = {
    kind: "record",
    fields: [
      { name: "label", kind: "string" },
      { name: "value", kind: "number" },
    ],
  };

  it("reads lists that are written out, and writes records on lines of their own", async () => {
    const module = await load(
      new SourceModules(),
      "/project/src/a.ts",
      `export const a = [{ label: "A", value: 3 }, { value: -1 }];\nexport const b = [{ label: SIZE }];\n`,
    );
    const [a, b] = module.ast.program.body.map(
      (statement) => (statement as any).declaration.declarations[0].init,
    );
    expect(getListValue(a, item)).toEqual([{ label: "A", value: 3 }, { value: -1 }]);
    // Part of it is calculated, so it can only be changed in code
    expect(getListValue(b, item)).toBeNull();
    expect(getListCode([{ value: 2, label: "B" }, { label: "C" }], item, "  ")).toBe(
      `[\n    { label: "B", value: 2 },\n    { label: "C" },\n  ]`,
    );
  });
});

describe("undoing changes to files", () => {
  let root: string;
  let editor: SourceEditor;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "presenter-editor-test-"));
    editor = new SourceEditor(new SourceModules(), new SourceFiles(root));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("puts back what an agent changed, unless the file has changed since", async () => {
    const file = path.join(root, "notes.txt");
    writeFileSync(file, "before");
    const before = new Map([[file, Buffer.from("before")]]);
    writeFileSync(file, "after");
    const { edits } = await editor.recordChanges(before, new Map([[file, Buffer.from("after")]]));

    writeFileSync(file, "changed again");
    expect(() => editor.revert(edits)).toThrow(/changed since/);
    expect(readFileSync(file, "utf8")).toBe("changed again");

    writeFileSync(file, "after");
    editor.revert(edits);
    expect(readFileSync(file, "utf8")).toBe("before");
  });

  it("undoes typing that's saved soon after other typing in one step", () => {
    const file = path.join(root, "slide.ts");
    writeFileSync(file, "const a = 1;\n");
    editor.saveTypedCode(file, "const a = 1;\n", "const a = 12;\n");
    editor.saveTypedCode(file, "const a = 12;\n", "const a = 123;\n");

    editor.undo();
    expect(readFileSync(file, "utf8")).toBe("const a = 1;\n");
  });

  it("doesn't undo what something else changed between two saves of typing", () => {
    const file = path.join(root, "slide.ts");
    writeFileSync(file, "const a = 1;\n");
    editor.saveTypedCode(file, "const a = 1;\n", "const a = 12;\n");
    writeFileSync(file, "const b = 12;\n");
    editor.saveTypedCode(file, "const b = 12;\n", "const b = 123;\n");

    editor.undo();
    expect(readFileSync(file, "utf8")).toBe("const b = 12;\n");
  });

  it("refuses to save typing over a file that something else changed", () => {
    const file = path.join(root, "slide.ts");
    writeFileSync(file, "const a = 2;\n");
    expect(() => editor.saveTypedCode(file, "const a = 1;\n", "const a = 3;\n")).toThrow();
    expect(readFileSync(file, "utf8")).toBe("const a = 2;\n");
  });

  it("refuses to change settings files, which run as code outside of the presentation", () => {
    const file = path.join(root, "vite.config.ts");
    writeFileSync(file, "export default {};\n");
    const change = { file, before: "export default { a: 1 };\n", after: "export default {};\n" };
    expect(() => editor.saveTypedCode(file, change.after, change.before)).toThrow(/settings file/);
    expect(() => editor.revert([change])).toThrow(/settings file/);
    expect(readFileSync(file, "utf8")).toBe("export default {};\n");
  });
});

describe("editing lists in files", () => {
  let root: string;
  let modules: SourceModules;
  let lists: ListEditor;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "presenter-editor-test-")));
    modules = new SourceModules();
    const files = new SourceFiles(root);
    const catalog = new ComponentCatalog(files);
    const slideCode = new SlideCode(modules, files, new SourceEditor(modules, files), catalog);
    lists = new ListEditor(modules, slideCode, new SlideFiles(modules, files, catalog));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  async function write(name: string, code: string): Promise<SourceModule> {
    writeFileSync(path.join(root, name), code);
    return load(modules, path.join(root, name), code);
  }

  it("keeps the comments at the ends of lines when ungrouping", async () => {
    const { key } = await write(
      "slide.ts",
      `import { Group } from "presenter";

export const objects = [
  Group([
    a, // First
    b, // Second
  ]),
  c,
];
`,
    );
    await lists.ungroupItem({ item: { list: `${key}:list0`, index: 0 } });
    expect(readFileSync(path.join(root, "slide.ts"), "utf8")).toContain(
      `[\n  a, // First\n  b, // Second\n  c,\n]`,
    );
  });

  it("only removes a slide's file if no other page uses it", async () => {
    await write("a.ts", `export const a = Slide({});\n`);
    await write("b.ts", `export default Slide({});\n`);
    const { key } = await write(
      "index.ts",
      `import { a } from "./a";\nimport b from "./b";\n\nexport const slides = [a, b, c];\n`,
    );
    // Another page's code isn't loaded
    writeFileSync(path.join(root, "other.ts"), `import { a } from "./a";\n`);

    const list = `${key}:list0` as const;
    await lists.removeItems({ areSlides: true, items: [0, 1].map((index) => ({ list, index })) });
    expect(existsSync(path.join(root, "a.ts"))).toBe(true);
    expect(existsSync(path.join(root, "b.ts"))).toBe(false);
  });
});

describe("finding a theme", () => {
  it("finds colors and fonts in constants, but not in slides", () => {
    const code = `import { Color, Text } from "presenter";

export const Theme = {
  Color: { PRIMARY: Color(255, 255, 255), ACCENT: Color("#f80") },
  Font: { BODY: '"Noto Sans", sans-serif' },
  FontSize: { SMALL: 10 },
} as const;

const title = Text({ color: Color(1, 2, 3) });
`;
    const [group] = findThemeGroups(code, "theme.ts");

    expect(group?.name).toBe("Theme");
    expect(
      group?.values.map(({ code, color, font, path }) => ({ path, code, color, font })),
    ).toEqual([
      {
        path: ["Color", "PRIMARY"],
        code: "Color(255, 255, 255)",
        color: { red: 255, green: 255, blue: 255, alpha: 1 },
        font: null,
      },
      {
        path: ["Color", "ACCENT"],
        code: 'Color("#f80")',
        color: { red: 255, green: 136, blue: 0, alpha: 1 },
        font: null,
      },
      {
        path: ["Font", "BODY"],
        code: `'"Noto Sans", sans-serif'`,
        color: null,
        font: '"Noto Sans", sans-serif',
      },
    ]);
    // Where each value is, so it can be replaced
    for (const value of group!.values) {
      expect(code.slice(value.start, value.end)).toBe(value.code);
    }
  });
});

describe("tracing text", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "presenter-editor-test-")));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("finds the text's own call when the code inside Text is traced too", async () => {
    const library = path.join(root, "text.ts");
    writeFileSync(
      library,
      `export function Text(text: any, props: any) {
  const content = typeof text === "number" ? { text: "", value: text } : { text, value: null };
  return create({ ...content, ...props });
}
function create(props: any) {
  return props;
}
`,
    );
    const file = path.join(root, "slide.ts");
    const code = `import { Text } from "./text";

const score = Text(85, { x: 10 });
`;
    writeFileSync(file, code);
    const modules = new SourceModules();
    const libraryModule = await load(modules, library, readFileSync(library, "utf8"));
    const module = await load(modules, file, code);
    const inner = libraryModule.calls.findIndex((call) => getCalleeName(call.callee) === "create");
    const outer = module.calls.findIndex((call) => getCalleeName(call.callee) === "Text");
    const traces = traceProperties(modules, new SourceFiles(root), {
      frames: [
        { site: getSiteId(libraryModule.key, inner), result: "" },
        { site: getSiteId(module.key, outer), result: "" },
      ],
      keys: [TEXT_CONTENT],
    });
    const step = traces[TEXT_CONTENT]?.steps.at(-1);
    expect(step?.action.type === "replace" && step.action.expression.text).toBe("85");
  });
});

describe("choosing how an animation changes text", () => {
  /** Changes the interpolator of the only animation in a slide's code. */
  async function setInterpolator(code: string, interpolator: ContentInterpolatorName | null) {
    const modules = new SourceModules();
    const module = await load(modules, "/project/src/slide.ts", code);
    const call = module.calls.find((other) => getCalleeName(other.callee) === "Animate")!;
    const draft = {
      module,
      output: new MagicString(module.code),
      imports: new ImportEditor(module),
    };
    setContentInterpolator(draft, modules, call, interpolator);
    draft.imports.apply(draft.output);
    return draft.output.toString();
  }

  it("adds an interpolator to the options, importing it", async () => {
    const code = `import { Animate, Slide, Text } from "presenter";

const label = Text("A");
export const A = Slide({
  objects: [label],
  animations: [Animate(label, { text: "B" }, { duration: 500 })],
});
`;
    const output = await setInterpolator(code, "retypeText");
    expect(output).toContain(`import { Animate, retypeText, Slide, Text } from "presenter";`);
    expect(output).toContain(
      `Animate(label, { text: "B" }, { duration: 500, interpolators: [retypeText] })`,
    );
  });

  it("replaces one text interpolator with another, keeping any others", async () => {
    const code = `import { Animate, retypeText, Slide, Text } from "presenter";
import { glow } from "./glow";

const label = Text("A");
export const A = Slide({
  objects: [label],
  animations: [Animate(label, { text: "B" }, { interpolators: [retypeText, glow] })],
});
`;
    const output = await setInterpolator(code, "switchText");
    expect(output).toContain(`import { Animate, Slide, switchText, Text } from "presenter";`);
    expect(output).toContain(`{ interpolators: [switchText, glow] }`);
  });

  it("imports the one for equations from where equations come from", async () => {
    const code = `import { Animate, Slide } from "presenter";
import { Equation } from "presenter/equation";

const sum = Equation("a + b");
export const A = Slide({ objects: [sum], animations: [Animate(sum, { latex: "b + a" })] });
`;
    const output = await setInterpolator(code, "fadeEquation");
    expect(output).toContain(`import { Equation, fadeEquation } from "presenter/equation";`);
    expect(output).toContain(`{ interpolators: [fadeEquation] }`);
    expect(await setInterpolator(output, null)).toBe(code);
  });

  it("takes out the interpolator to fade, as animations do by default", async () => {
    const code = `import { Animate, Slide, switchText, Text } from "presenter";

const label = Text("A");
export const A = Slide({
  objects: [label],
  animations: [Animate(label, { text: "B" }, { duration: 500, interpolators: [switchText] })],
});
`;
    const output = await setInterpolator(code, null);
    expect(output).toContain(`import { Animate, Slide, Text } from "presenter";`);
    expect(output).toContain(`Animate(label, { text: "B" }, { duration: 500 })`);
  });

  it.each(["FAST", "FAST * 2"])("keeps a duration that's calculated: %s", async (duration) => {
    const code = `import { Animate, Slide, Text } from "presenter";

const FAST = 200;
const label = Text("A");
export const A = Slide({ objects: [label], animations: [Animate(label, { text: "B" }, ${duration})] });
`;
    expect(await setInterpolator(code, "retypeText")).toContain(
      `Animate(label, { text: "B" }, { duration: ${duration}, interpolators: [retypeText] })`,
    );
  });

  it("refuses to fade if the interpolators could come from other code", async () => {
    const code = `import { Animate, Slide, Text } from "presenter";
import { OPTIONS } from "./options";

const label = Text("A");
export const A = Slide({
  objects: [label],
  animations: [Animate(label, { text: "B" }, { ...OPTIONS, delay: 100 })],
});
`;
    await expect(setInterpolator(code, null)).rejects.toThrow("only be changed in the code");
  });
});

describe("duplicating objects", () => {
  it("connects a copied line to the copies of its objects, with their own changes", async () => {
    const code = `import { Arrow, Rectangle, Slide } from "presenter";

const box = Rectangle({ x: 10 });
const other = Rectangle({ x: 500 });
const arrow = Arrow({ from: box, to: other });

export const A = Slide({ objects: [arrow, box, other] });
`;
    const modules = new SourceModules();
    const module = await load(modules, "/project/slides.ts", code);
    const output = new MagicString(code);
    const start = code.indexOf("10");
    const change = { type: "replace", module: module.key, start, end: start + 2, text: "60" };
    const copies = new Duplicator(modules).duplicateValues(
      { module, output, imports: new ImportEditor(module) },
      [
        { element: findElement(module, "arrow"), changes: [] },
        { element: findElement(module, "box"), changes: [change as Change] },
      ],
    );
    expect(copies).toEqual(["arrow2", "box2"]);
    expect(output.toString()).toContain("const box2 = Rectangle({ x: 60 });");
    expect(output.toString()).toContain("const arrow2 = Arrow({ from: box2, to: other });");
  });
});
