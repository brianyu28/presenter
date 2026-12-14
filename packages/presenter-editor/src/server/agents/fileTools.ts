import { isUtf8 } from "buffer";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "fs";
import path from "path";

import { AgentTask } from "./Agent";

/** A tool that an agent can ask the editor to use, described with a JSON schema. */
export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", "build"]);
const MAX_LISTED_FILES = 500;
const MAX_MATCHES = 200;
const MAX_LINES = 2000;
const MAX_LINE_LENGTH = 300;
const MAX_FILE_SIZE = 2_000_000;

const PATH_PARAMETER = {
  type: "string",
  description: "From the presentation's directory, unless it starts with a slash",
};
const DIRECTORY_PARAMETER = {
  type: ["string", "null"],
  description: "From the presentation's directory, or null for the presentation itself",
};

export const FILE_TOOLS: ToolDefinition[] = [
  {
    name: "list_files",
    description:
      "Lists the files in a directory and the ones inside it, apart from node_modules, build " +
      "output, and hidden directories.",
    parameters: {
      type: "object",
      properties: { directory: DIRECTORY_PARAMETER },
      required: ["directory"],
      additionalProperties: false,
    },
  },
  {
    name: "search_files",
    description:
      "Finds lines that match a JavaScript regular expression in the files in a directory, and " +
      "returns each as path:line: text.",
    parameters: {
      type: "object",
      properties: { pattern: { type: "string" }, directory: DIRECTORY_PARAMETER },
      required: ["pattern", "directory"],
      additionalProperties: false,
    },
  },
  {
    name: "read_file",
    description: `Returns what's in a text file, up to ${MAX_LINES} lines at a time.`,
    parameters: {
      type: "object",
      properties: {
        path: PATH_PARAMETER,
        start_line: {
          type: ["integer", "null"],
          description: "The first line to read, from 1, or null for the start",
        },
      },
      required: ["path", "start_line"],
      additionalProperties: false,
    },
  },
  {
    name: "edit_file",
    description:
      "Replaces text in a file. The text to replace has to match the file exactly, including " +
      "spaces, and appear only once unless replace_all is true. Include enough of the lines " +
      "around it to make it unique.",
    parameters: {
      type: "object",
      properties: {
        path: PATH_PARAMETER,
        old_text: { type: "string" },
        new_text: { type: "string" },
        replace_all: { type: ["boolean", "null"] },
      },
      required: ["path", "old_text", "new_text", "replace_all"],
      additionalProperties: false,
    },
  },
  {
    name: "write_file",
    description: "Creates a file, or replaces everything in one. Use edit_file to change a part.",
    parameters: {
      type: "object",
      properties: { path: PATH_PARAMETER, content: { type: "string" } },
      required: ["path", "content"],
      additionalProperties: false,
    },
  },
];

/** Says what a tool is doing, like "Reading TitleSlide.ts". */
export function describeFileTool(name: string, input: Record<string, unknown>): string {
  const file = typeof input["path"] === "string" ? path.basename(input["path"]) : "a file";
  switch (name) {
    case "read_file":
      return `Reading ${file}`;
    case "edit_file":
    case "write_file":
      return `Editing ${file}`;
    default:
      return "Searching the code";
  }
}

type Access = Pick<
  AgentTask,
  "directory" | "editableDirectories" | "readableDirectories" | "protectedFiles"
>;

/**
 * Reads and changes files for an agent that the editor runs, by the same rules that Claude Code is
 * given: it can read the presentation and its libraries, and only change what's editable.
 */
export class FileTools {
  constructor(private readonly access: Access) {}

  /** Uses a tool, and returns what to tell the agent, which explains what went wrong if anything did. */
  run(name: string, input: Record<string, unknown>): string {
    try {
      switch (name) {
        case "list_files":
          return this.list(this.resolveDirectory(input["directory"]));
        case "search_files":
          return this.search(String(input["pattern"]), this.resolveDirectory(input["directory"]));
        case "read_file":
          return this.read(this.resolve(input["path"]), Number(input["start_line"] ?? 1));
        case "edit_file":
          return this.edit(
            this.resolve(input["path"]),
            String(input["old_text"]),
            String(input["new_text"]),
            input["replace_all"] === true,
          );
        case "write_file":
          return this.write(this.resolve(input["path"]), String(input["content"]));
        default:
          return `There isn't a tool called ${name}.`;
      }
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  private list(directory: string): string {
    const files = findFiles(directory, MAX_LISTED_FILES + 1).map((file) => this.display(file));
    return files.length > MAX_LISTED_FILES
      ? `${files.slice(0, MAX_LISTED_FILES).join("\n")}\n(There are more. List a directory inside this one to see them.)`
      : files.join("\n") || "There aren't any files.";
  }

  private search(pattern: string, directory: string): string {
    const expression = new RegExp(pattern);
    const matches: string[] = [];
    for (const file of findFiles(directory, Infinity)) {
      const contents = readText(file);
      contents?.split("\n").forEach((line, index) => {
        if (matches.length <= MAX_MATCHES && expression.test(line)) {
          matches.push(
            `${this.display(file)}:${index + 1}: ${line.trim().slice(0, MAX_LINE_LENGTH)}`,
          );
        }
      });
      if (matches.length > MAX_MATCHES) {
        return `${matches.slice(0, MAX_MATCHES).join("\n")}\n(There are more matches.)`;
      }
    }
    return matches.join("\n") || "Nothing matches.";
  }

  private read(file: string, startLine: number): string {
    this.checkReadable(file);
    if (!existsSync(file) || !statSync(file).isFile()) {
      return `There isn't a file at ${this.display(file)}.`;
    }
    const contents = readText(file);
    if (contents === null) {
      return `${this.display(file)} isn't a text file, or it's too large to read.`;
    }
    const lines = contents.split("\n");
    const start = Math.max(1, Math.floor(startLine) || 1);
    const end = Math.min(lines.length, start + MAX_LINES - 1);
    const text = lines.slice(start - 1, end).join("\n");
    return end < lines.length
      ? `${text}\n(That's lines ${start} to ${end} of ${lines.length}. Read from line ${end + 1} to see more.)`
      : text;
  }

  private edit(file: string, oldText: string, newText: string, replaceAll: boolean): string {
    this.checkEditable(file);
    const contents = existsSync(file) ? readText(file) : null;
    if (contents === null) {
      return `There isn't a text file at ${this.display(file)}.`;
    }
    const count = contents.split(oldText).length - 1;
    if (oldText === "" || count === 0) {
      return `That text isn't in ${this.display(file)}. Read the file again to see what's there.`;
    }
    if (count > 1 && !replaceAll) {
      return `That text is in ${this.display(file)} ${count} times. Include more of the lines around it, or set replace_all.`;
    }
    // A function keeps `$` in the new text from meaning anything
    const edited = replaceAll
      ? contents.split(oldText).join(newText)
      : contents.replace(oldText, () => newText);
    writeFileSync(file, edited);
    return `Edited ${this.display(file)}.`;
  }

  private write(file: string, content: string): string {
    this.checkEditable(file);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
    return `Saved ${this.display(file)}.`;
  }

  private resolve(file: unknown): string {
    if (typeof file !== "string" || file === "") {
      throw new Error("A path is needed.");
    }
    return path.resolve(this.access.directory, file);
  }

  private resolveDirectory(directory: unknown): string {
    const resolved = directory === null || directory === undefined ? "." : directory;
    const result = this.resolve(resolved);
    this.checkReadable(result);
    if (!existsSync(result) || !statSync(result).isDirectory()) {
      throw new Error(`There isn't a directory at ${this.display(result)}.`);
    }
    return result;
  }

  private checkReadable(file: string): void {
    const { directory, editableDirectories, readableDirectories } = this.access;
    // Packages are often links to somewhere else, which agents are allowed to follow
    const isReadable =
      contains(path.join(directory, "node_modules"), file) ||
      [directory, ...editableDirectories, ...readableDirectories].some((allowed) =>
        contains(allowed, getRealPath(file)),
      );
    if (!isReadable) {
      throw new Error(
        `${file} is outside of the presentation and its libraries, so it can't be read.`,
      );
    }
  }

  /** Follows links, so that a link can't lead anywhere that couldn't be changed anyway. */
  private checkEditable(file: string): void {
    const { directory, editableDirectories, protectedFiles, readableDirectories } = this.access;
    const real = getRealPath(file);
    const parts = [...file.split(path.sep), ...real.split(path.sep)];
    const isEditable =
      !parts.includes("node_modules") &&
      !parts.includes(".git") &&
      [directory, ...editableDirectories].some((allowed) => contains(allowed, real)) &&
      !readableDirectories.some((readable) => contains(readable, real)) &&
      !protectedFiles.some((pattern) => matches(path.relative(directory, real), pattern));
    if (!isEditable) {
      throw new Error(
        `${this.display(file)} can't be changed. Only files in the presentation can be, and ` +
          "libraries when the message says so, apart from node_modules, Git, and Vite's settings.",
      );
    }
  }

  /** Writes paths in the presentation from its directory, which is shorter. */
  private display(file: string): string {
    const { directory } = this.access;
    return contains(directory, file) ? path.relative(directory, file) || "." : file;
  }
}

/** Returns where a file really is, including one that doesn't exist yet in a directory that's a link. */
function getRealPath(file: string): string {
  let existing = file;
  while (!existsSync(existing) && path.dirname(existing) !== existing) {
    existing = path.dirname(existing);
  }
  return path.join(realpathSync(existing), path.relative(existing, file));
}

/** Whether a path matches a pattern like a `.gitignore`, where a name without a slash matches anywhere. */
function matches(relativePath: string, pattern: string): boolean {
  const toExpression = (glob: string) =>
    glob
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "\0")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]")
      .replace(/\0/g, ".*");
  const normalized = relativePath.split(path.sep).join("/");
  const expression = pattern.includes("/")
    ? new RegExp(`^${toExpression(pattern.replace(/^\//, ""))}$`)
    : new RegExp(`(^|/)${toExpression(pattern)}$`);
  return expression.test(normalized);
}

function findFiles(directory: string, limit: number): string[] {
  const files: string[] = [];
  const visit = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (files.length >= limit) {
        return;
      }
      const file = path.join(current, entry.name);
      if (entry.isFile()) {
        files.push(file);
      } else if (
        entry.isDirectory() &&
        !entry.name.startsWith(".") &&
        !SKIPPED_DIRECTORIES.has(entry.name)
      ) {
        visit(file);
      }
    }
  };
  visit(directory);
  return files;
}

function readText(file: string): string | null {
  if (statSync(file).size > MAX_FILE_SIZE) {
    return null;
  }
  const contents = readFileSync(file);
  return isUtf8(contents) ? contents.toString("utf8") : null;
}

function contains(directory: string, file: string): boolean {
  const relativePath = path.relative(directory, file);
  return !relativePath.startsWith("..") && !path.isAbsolute(relativePath);
}
