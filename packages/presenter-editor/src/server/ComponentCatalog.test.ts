/**
 * @jest-environment node
 */
/// <reference types="jest" />
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

import { ComponentCatalog } from "./ComponentCatalog";
import { SourceFiles } from "./SourceFiles";

const REPOSITORY = path.resolve(__dirname, "../../../..");

describe("components that show text", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "presenter-editor-test-")));
    const library = path.join(root, "node_modules/presenter");
    mkdirSync(library, { recursive: true });
    mkdirSync(path.join(root, "src"));
    // Uses the types in the source code, which might not have been built
    writeFileSync(path.join(library, "package.json"), `{ "types": "index.d.ts" }`);
    writeFileSync(path.join(library, "index.d.ts"), `export * from "${REPOSITORY}/src/index";`);
    const typescript = path.join(REPOSITORY, "node_modules/typescript");
    symlinkSync(typescript, path.join(root, "node_modules/typescript"), "junction");
    writeFileSync(
      path.join(root, "tsconfig.json"),
      `{ "compilerOptions": { "module": "ESNext", "moduleResolution": "bundler", "strict": true } }`,
    );
    writeFileSync(
      path.join(root, "src/Label.ts"),
      `import { LiveValue, Text, TextContent } from "presenter";

export const Label = (text: TextContent | LiveValue<TextContent>, props: { size?: number | LiveValue<number> } = {}) =>
  Text(text, { fontSize: props.size ?? 50 });
`,
    );
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("adds them with text in them, even if they can take live values or numbers", () => {
    const catalog = new ComponentCatalog(new SourceFiles(root));
    const components = catalog.getComponents();
    const placement = { x: 10, y: 20, width: 400, height: 200 };
    for (const name of ["Text", "Label"]) {
      const component = components.find((other) => other.name === name)!;
      const code = catalog.createArguments(component, { placement, title: null }, (id) => id);
      expect(code).toMatch(/^"Text"/);
    }
  });
});
