/// <reference types="jest" />
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "fs";
import MagicString from "magic-string";
import { tmpdir } from "os";
import path from "path";
import type { NumberFormat, Presentation, Slide, SlideObject } from "presenter";
import ts from "typescript";

import * as presenter from "../../../../../src/index";
import { Runtime } from "../../runtime/runtime";
import { applyChanges } from "../../server/codeEdits";
import { ImportEditor } from "../../server/ImportEditor";
import { SourceFiles } from "../../server/SourceFiles";
import { SourceModule, SourceModules } from "../../server/SourceModules";
import { traceProperties } from "../../server/traceProperties";
import type { Change, TraceRequest } from "../../shared/protocol";
import { api } from "../api";
import { Preview } from "../canvas/Preview";
import type { Editor } from "../editor";
import type { ObjectAnimation } from "../session/objects";
import { SourceInfo } from "../session/SourceInfo";
import { PropertyEdits, PropertyValues } from "./PropertyEdits";

/**
 * These make edits like the panel does, to code that then runs again, so they fail if what's on the
 * slide isn't what was asked for, as well as if the code isn't what someone would write.
 */

jest.mock("../api", () => ({
  api: { trace: jest.fn(), edit: jest.fn(), inspect: jest.fn(), getUsers: jest.fn() },
}));

const HEADER = `import * as P from "presenter";
import { Animate, Slide, Text } from "presenter";

`;

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "presenter-editor-test-")));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

interface Loaded {
  readonly modules: SourceModules;
  readonly module: SourceModule;
  readonly runtime: Runtime;
  readonly slide: Slide;
}

/** Runs a slide's code as the editor's server gives it to the page. */
async function loadSlide(code: string): Promise<Loaded> {
  const file = path.join(root, "slide.ts");
  writeFileSync(file, code);
  const modules = new SourceModules();
  const { code: instrumented } = (await modules.instrument(file, code, true, async () => null))!;
  const runtime = new Runtime(null);
  runtime.library = presenter as never;
  Object.assign(window, { __presenterEditor: runtime });
  const { outputText } = ts.transpileModule(instrumented, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {} as { slide: Slide };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function("require", "exports", outputText)(() => presenter, exports);
  return { modules, module: modules.getAll()[0]!, runtime, slide: exports.slide };
}

interface EditOptions {
  readonly build?: number;
  /** Which of the slide's animations is selected, so that changes go in it */
  readonly animation?: number;
}

/**
 * Makes an edit to the first object on a slide. Returns the code after the first line that isn't
 * an import, what the text shows, and anything that the editor says about it.
 */
async function edit(
  body: string,
  makeEdit: (edits: PropertyEdits) => void,
  { animation, build = 0 }: EditOptions = {},
) {
  const code = HEADER + body;
  const { module, modules, runtime, slide } = await loadSlide(code);
  let output = code;
  let content: unknown;
  let note = "";
  let finish = (): void => {};

  jest
    .mocked(api.trace)
    .mockImplementation(async (requests: TraceRequest[]) =>
      requests.map((request) => traceProperties(modules, new SourceFiles(root), request)),
    );
  jest.mocked(api.inspect).mockResolvedValue(new Map());
  jest.mocked(api.getUsers).mockResolvedValue([]);
  jest.mocked(api.edit).mockImplementation((async (changes: Change[]) => {
    const result = new MagicString(code);
    const imports = new ImportEditor(module);
    applyChanges(result, imports, module, changes);
    imports.apply(result);
    output = result.toString();
  }) as never);

  const object = slide.objects[0]!;
  const main = { object, parents: [], path: { slideIndex: 0, childIndices: [0] } };
  const editor = {
    session: { runtime },
    slide,
    position: { slideIndex: 0, buildIndex: build },
    selection: { main, getAll: () => [main] },
    build: {
      isChangingStart: false,
      changedAnimation: animation === undefined ? null : slide.animations.flat()[animation],
      parts: slide.animations[build - 1] ?? [],
    },
    agents: { isLocked: () => false },
    audio: { isVideo: false },
    playback: { cancel: () => {} },
    propertiesPanel: { update: () => {} },
    header: {},
    messages: { showNote: (text: string) => (note = text), describeNote: () => {} },
    refresh: () => {},
    edits: {
      run: (action: () => Promise<unknown>) => void action().finally(() => finish()),
      send: async (
        request: () => Promise<unknown>,
        { isCorrect }: { isCorrect: (session: { presentation: Presentation }) => boolean },
      ) => {
        await request();
        const after = await loadSlide(output);
        const presentation = { slides: [after.slide] } as unknown as Presentation;
        expect({ output, isCorrect: isCorrect({ presentation } as never) }).toEqual({
          output,
          isCorrect: true,
        });
        content = getContent(after.slide, build);
        return true;
      },
    },
  } as unknown as Editor;
  Object.assign(editor, { source: new SourceInfo(editor), preview: new Preview(editor) });

  await new Promise<void>((resolve, reject) => {
    finish = resolve;
    try {
      makeEdit(new PropertyEdits(editor));
    } catch (error) {
      reject(error);
    }
  });
  return { code: output.slice(HEADER.length).split("\nexport")[0]!, output, content, note };
}

/** Returns what a slide's first object says after some of its builds. */
function getContent({ animations, objects }: Slide, build: number): unknown {
  const [object] = objects;
  const props = animations
    .slice(0, build)
    .flat()
    .filter((animation): animation is ObjectAnimation => "object" in animation)
    .map((animation) =>
      "text" in animation.props ? { value: null, ...animation.props } : animation.props,
    );
  return presenter.getTextContent(Object.assign({}, object as SlideObject, ...props));
}

const change = (values: PropertyValues) => (edits: PropertyEdits) => edits.change(values);
const setValue = (value: number | null) => (edits: PropertyEdits) => edits.changeTextValue(value);
const setFormat = (format: NumberFormat | null) => (edits: PropertyEdits) =>
  edits.changeTextFormat(format);

/** Returns code for a slide with one text object, `score`. */
function getSlide(text: string, animations = ""): string {
  return `const score = ${text};
export const slide = Slide({ objects: [score], animations: [${animations}] });
`;
}

it("writes numbers exactly as they were typed", async () => {
  const { code } = await edit(getSlide("Text(85)"), change({ value: 3.14159 }));
  expect(code).toBe("const score = Text(3.14159);");
  // Only the noise from working out the new offset is left out
  const offset = await edit(
    `const START = 0.1;\n${getSlide("Text(START + 40)")}`,
    change({ value: 50.123 }),
  );
  expect(offset.code).toContain("Text(START + 50.023)");
});

it("turns text into a number and back where the code has it", async () => {
  const number = await edit(getSlide(`Text("Hi", { x: 1 })`), setValue(5));
  expect(number.code).toBe("const score = Text(5, { x: 1 });");
  const text = await edit(
    getSlide(`Text("", { value: 0.85, format: { style: "percent" }, x: 1 })`),
    setValue(null),
  );
  expect(text.code).toBe(`const score = Text("85%", { x: 1 });`);
});

it("keeps constants when text stops using them, and says so", async () => {
  const { code, note } = await edit(
    `const TOTAL = 85;\n${getSlide("Text(TOTAL)")}`,
    setValue(null),
  );
  expect(code).toBe(`const TOTAL = 85;\nconst score = Text("85");`);
  expect(note).toBe("Replaced “TOTAL” with a fixed value.");
});

it("overrides a number or a format that comes from a spread", async () => {
  const stat = `const STAT = { value: 5, format: { suffix: "!" } };\n`;
  const text = await edit(stat + getSlide(`Text("", { ...STAT })`), setValue(null));
  expect(text.code).toBe(`${stat}const score = Text("5!", { ...STAT, value: null });`);
  const format = await edit(
    stat + getSlide(`Text("", { ...STAT, format: { prefix: "$" } })`),
    setFormat(null),
  );
  expect(format.code).toBe(`${stat}const score = Text("", { ...STAT, format: null });`);
});

it("changes what an animation shows in the animation", async () => {
  const count = getSlide("Text(85)", "[Animate(score, { x: 5, value: 90 })]");
  expect((await edit(count, setValue(null), { build: 1 })).output).toContain(
    `Animate(score, { x: 5, text: "90" })`,
  );
  const retype = getSlide(`Text("A")`, `[Text.retype(score, "B", 500)]`);
  expect((await edit(retype, change({ text: "C" }), { build: 1 })).output).toContain(
    `Text.retype(score, "C", 500)`,
  );
  expect((await edit(retype, setValue(4), { build: 1 })).output).toContain(
    "Text.retype(score, 4, 500)",
  );
  const format = getSlide("Text(85)", `[Animate(score, { value: 90, format: { prefix: "$" } })]`);
  expect((await edit(format, setFormat(null), { build: 1 })).output).toContain(
    "{ value: 90, format: null }",
  );
});

it("changes one option of a format, keeping the rest of its code", async () => {
  const code = `const CODE = "EUR";
const score = Text(5, {
  format: {
    // Money is in euros
    style: "currency",
    currency: CODE,
    prefix: "~",
  },
});
export const slide = Slide({ objects: [score] });
`;
  const { code: output, content } = await edit(
    code,
    setFormat({ style: "currency", currency: "EUR", maximumFractionDigits: 0 }),
  );
  expect(output).toContain(`    // Money is in euros
    style: "currency",
    currency: CODE,
    maximumFractionDigits: 0,
  },`);
  expect(content).toBe("€5");
});

it("divides numbers by 100 when they become percentages, unless they're fractions", async () => {
  const percent = setFormat({ style: "percent" });
  const counting = getSlide("Text(0)", "[Animate(score, { value: 85 })]");
  const { content, output } = await edit(counting, percent, { build: 1 });
  expect(content).toBe("85%");
  expect(output).toContain(`Text(0, { format: { style: "percent" } })`);
  expect(output).toContain("Animate(score, { value: 0.85 })");
  expect((await edit(getSlide("Text(0.85)"), percent)).content).toBe("85%");

  const calculated = await edit(`const TOTAL = 85;\n${getSlide("Text(TOTAL / 2)")}`, percent);
  expect(calculated.code).toContain("Text(TOTAL / 2, ");
  expect(calculated.note).toContain("couldn’t be divided by 100");
});

it("doesn't turn a color that other things use into a gradient", async () => {
  const body = `import { Color } from "presenter";
const BLUE = Color("#00f");
const texts = [1, 2].map((y) => Text("Hello", { y, backgroundColor: BLUE, color: BLUE }));
export const slide = Slide({ objects: texts });
`;
  const { BLUE, RED } = presenter.Color;
  const gradient = presenter.LinearGradient({ colors: [RED, BLUE] });
  const { code, note } = await edit(body, change({ backgroundColor: gradient }));
  expect(HEADER + body).toContain(code);
  expect(note).toContain("cannot be edited");
});
