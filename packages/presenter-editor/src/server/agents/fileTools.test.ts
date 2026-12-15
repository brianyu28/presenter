/**
 * @jest-environment node
 */
/// <reference types="jest" />
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import path from "path";

import { FileTools } from "./fileTools";
import { PROTECTED_FILES } from "./protectedFiles";

describe("FileTools", () => {
  let directory: string;
  beforeEach(() => {
    directory = realpathSync(mkdtempSync(path.join(tmpdir(), "file-tools-")));
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  /** An agent that the editor runs can only change what Claude Code would be allowed to. */
  test("only changes files in the presentation, apart from protected ones", () => {
    const root = path.join(directory, "deck");
    const library = path.join(directory, "library");
    const outside = path.join(directory, "outside");
    for (const folder of [
      `${root}/src`,
      `${root}/node_modules`,
      `${root}/.git`,
      library,
      outside,
    ]) {
      mkdirSync(folder, { recursive: true });
    }
    writeFileSync(path.join(root, "src/slide.ts"), 'Text("Old");\n');
    writeFileSync(path.join(root, ".git/config"), "[core]\n");
    writeFileSync(path.join(library, "index.ts"), "export {};\n");
    writeFileSync(path.join(outside, "secret.txt"), "secret\n");
    symlinkSync(library, path.join(root, "node_modules/library"));
    symlinkSync(outside, path.join(root, "linked"));
    const tools = new FileTools({
      directory: root,
      editableDirectories: [],
      readableDirectories: [library],
      protectedFiles: PROTECTED_FILES,
    });
    const edit = (file: string) =>
      tools.run("edit_file", { path: file, old_text: "", new_text: "x", replace_all: true });
    const write = (file: string) => tools.run("write_file", { path: file, content: "changed" });

    expect(
      tools.run("edit_file", { path: "src/slide.ts", old_text: "Old", new_text: "$&New" }),
    ).toBe("Edited src/slide.ts.");
    expect(readFileSync(path.join(root, "src/slide.ts"), "utf8")).toBe('Text("$&New");\n');
    expect(write("src/new/file.ts")).toBe("Saved src/new/file.ts.");
    expect(tools.run("read_file", { path: "node_modules/library/index.ts" })).toBe("export {};\n");

    for (const file of [
      "node_modules/library/index.ts",
      "node_modules/other.txt",
      ".git/config",
      ".GIT/hooks/pre-commit",
      "vite.config.ts",
      "VITE.CONFIG.TS",
      "src/prettier.config.mjs",
      "package.json",
      ".prettierrc",
      "../outside/secret.txt",
      "linked/secret.txt",
      "linked/new.txt",
      library,
    ]) {
      expect(write(file)).toMatch(/can't be changed/);
    }
    expect(edit(".git/config")).toMatch(/can't be changed/);
    expect(readFileSync(path.join(root, ".git/config"), "utf8")).toBe("[core]\n");
    expect(existsSync(path.join(root, "vite.config.ts"))).toBe(false);
    expect(tools.run("read_file", { path: "linked/secret.txt" })).toMatch(/can't be read/);
    expect(tools.run("read_file", { path: "/etc/hosts" })).toMatch(/can't be read/);
  });
});
