import * as fs from "fs";
import * as path from "path";
import { parseArgs } from "util";

import { input } from "./cli";
import {
  addTheme,
  getLocalDirectory,
  getPackageManager,
  installPackages,
  isInPnpmWorkspace,
} from "./packageManager";
import { copyTemplate, writeTemplate } from "./templates";

const HELP = `Usage: create-presenter [name] [options]

Options:
  --lib              Create a library to share between presentations
  --source           Share a library's TypeScript source directly, instead of building it
  --theme <package>  Start a presentation from a library, such as @scope/my-library or ../my-library
  --prettier         Set up Prettier to format code
  -h, --help         Show this message`;

async function main() {
  const { positionals, values } = parseArgs({
    // Some package managers pass along the `--` that separates their own options
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      lib: { type: "boolean" },
      prettier: { type: "boolean" },
      source: { type: "boolean" },
      theme: { type: "string" },
    },
  });
  const { help, lib: isLib = false, source: isSource = false, theme } = values;
  if (help) {
    console.log(HELP);
    return;
  }
  if (isLib && theme !== undefined) {
    throw new Error("--theme is only for presentations, so it can't be used with --lib.");
  }

  if (isSource && !isLib) {
    throw new Error("--source is only for libraries, so it needs to be used with --lib.");
  }
  if (theme !== undefined) {
    // Check that the library exists before creating anything
    getLocalDirectory(theme);
  }

  const projectType = isLib ? "library" : "presentation";
  console.log(`This utility will help you create a new Presenter.js ${projectType}.\n`);

  // Use the name from the command, e.g. `npm create presenter my-presentation`, or ask for one
  const nameArgument = positionals.join(" ");
  const name = nameArgument || (await input(`${projectType} name: (${projectType}) `));
  const projectName = getPackageName(name) || projectType;
  const projectTitle = name.replace(/["\\<>&]/g, "").trim() || "Presentation";
  const projectDirectory = path.resolve(projectName);

  if (fs.existsSync(projectDirectory)) {
    throw new Error(`Directory '${projectName}' already exists.`);
  }

  // Only ask for options if there were already questions to answer
  const shouldAsk = nameArgument === "" && process.stdin.isTTY;
  const hasPrettier =
    values.prettier ?? (shouldAsk && /^y/i.test(await input("Format code with Prettier? (y/N) ")));

  console.log(`Creating a new Presenter.js ${projectType} in ${projectName}...`);
  if (isLib) {
    // Leave the title in the library's starter files, for the presentations that use them
    writeTemplate("lib", projectDirectory, { projectName });
    writeTemplate(isSource ? "lib-source" : "lib-built", projectDirectory, { projectName });
  } else {
    writeTemplate("presentation", projectDirectory, { projectName, projectTitle });
  }
  if (hasPrettier) {
    addPrettier(projectDirectory);
  }

  console.log("Installing dependencies...");
  const packageManager = getPackageManager();
  if (packageManager === "pnpm" && !isInPnpmWorkspace(projectDirectory)) {
    // pnpm only runs the install scripts of packages that are allowed to have them
    fs.writeFileSync(
      path.join(projectDirectory, "pnpm-workspace.yaml"),
      "allowBuilds:\n  esbuild: true\n  skia-canvas: true\n",
    );
  }
  let starterDirectory: string | null = null;
  let installError: unknown = null;
  if (theme === undefined) {
    try {
      installPackages(packageManager, projectDirectory);
    } catch (error) {
      // Everything else is still set up, so the install can be run again by hand
      installError = error;
    }
  } else {
    try {
      starterDirectory = path.join(addTheme(packageManager, projectDirectory, theme), "starter");
    } catch (error) {
      // Without the library, there are no starter files to use, so the directory is removed for the
      // command to be run again
      fs.rmSync(projectDirectory, { recursive: true, force: true });
      throw error;
    }
    if (!fs.existsSync(starterDirectory)) {
      console.log(`\n${theme} was installed, but it doesn't have any starter files to use.`);
      starterDirectory = null;
    }
  }

  if (!isLib) {
    // A library's starter files are used instead of the default ones, so it can leave any out
    if (starterDirectory === null) {
      writeTemplate("presentation-starter", projectDirectory, { projectTitle });
    } else {
      copyTemplate(starterDirectory, projectDirectory, { projectName, projectTitle });
    }
    addEditorScript(packageManager, projectDirectory);
  }

  if (installError !== null) {
    console.error(`\n${installError instanceof Error ? installError.message : installError}`);
    console.log(`\nCreated ${projectType} "${projectName}" at ${projectDirectory}, but its`);
    console.log("dependencies couldn't be installed. To try again, run:");
    console.log(`\n  $ cd ${projectName}`);
    console.log(`\n  $ ${packageManager} install\n`);
    process.exitCode = 1;
    return;
  }

  console.log(
    `\n\x1b[32mSuccess! Created ${projectType} "${projectName}" at ${projectDirectory}\x1b[0m`,
  );
  if (isLib) {
    console.log("\nTo create a presentation that uses your library, run:");
    console.log(`\n  $ ${getCreateCommand(packageManager)} --theme ./${projectName}\n`);
    if (!isSource) {
      console.log("To rebuild your library whenever it changes, run this from its directory:");
      console.log(`\n  $ ${packageManager} run watch\n`);
    }
  } else {
    console.log("\nTo run your presentation, run:");
    console.log(`\n  $ cd ${projectName}`);
    console.log(`\n  $ ${packageManager} run serve\n`);
    console.log("To edit it in the visual editor instead, run:");
    console.log(`\n  $ ${packageManager} run editor\n`);
  }
}

/**
 * Adds a script that opens the visual editor. It runs the latest version without installing it,
 * since the editor is downloaded once for everyone's presentations and updates itself.
 */
function addEditorScript(packageManager: string, projectDirectory: string): void {
  const commands: Record<string, string> = {
    bun: "bunx presenter-editor",
    pnpm: "pnpm dlx presenter-editor",
  };
  const packagePath = path.join(projectDirectory, "package.json");
  const projectPackage = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  // Without --yes, npx asks before it downloads, which is what running the script asked for
  const command = commands[packageManager] ?? "npx --yes presenter-editor";
  projectPackage.scripts = { ...projectPackage.scripts, editor: command };
  fs.writeFileSync(packagePath, `${JSON.stringify(projectPackage, null, 2)}\n`);
}

function addPrettier(projectDirectory: string): void {
  writeTemplate("prettier", projectDirectory);

  const packagePath = path.join(projectDirectory, "package.json");
  const projectPackage = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  projectPackage.scripts.prettier = "prettier . --write";
  projectPackage.devDependencies = { prettier: "^3.8.1", ...projectPackage.devDependencies };
  fs.writeFileSync(packagePath, `${JSON.stringify(projectPackage, null, 2)}\n`);
}

/** Converts a name to one that's valid for both a package and a directory. */
function getPackageName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[._-]+/, "");
}

/** npm needs an extra `--` to pass options along to the command. */
function getCreateCommand(packageManager: string): string {
  return `${packageManager} create presenter my-presentation${packageManager === "npm" ? " --" : ""}`;
}

main().catch((error) => {
  console.error(`\n${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
