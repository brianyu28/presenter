import { randomBytes } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { parseArgs } from "util";

import { version } from "../package.json";
import { input } from "./cli";
import {
  addTheme,
  getCreateCommand,
  getEditorCommand,
  getLocalDirectory,
  getPackageManager,
  getRecursiveCommand,
  getWorkspaceVersion,
  installPackages,
  isPackage,
} from "./packageManager";
import {
  copyTemplate,
  getDependencyKey,
  type PackageJson,
  readPackage,
  readTemplate,
  updatePackage,
  writeFile,
  writeTemplate,
} from "./templates";
import {
  findWorkspace,
  PNPM_ALLOW_BUILDS,
  useCatalog,
  type Workspace,
  writeWorkspaceConfig,
} from "./workspace";

const HELP = `Usage: create-presenter [name] [options]

Options:
  --workspace         Create a workspace of presentations that share a library
  --lib               Create a library to share between presentations
  --relay <platform>  Create a relay for live presentations, on cloudflare or docker
  --source            Share a library's TypeScript source directly, instead of building it
  --markdown          Write the presentation's slides in Markdown, instead of TypeScript
  --theme <package>   Start a presentation from a library, such as @scope/my-library or ../my-library,
                      or from a directory that only has starter files
  --directory <name>  Name the directory and package, instead of using one made from [name]
  --prettier          Set up Prettier to format code
  -h, --help          Show this message

Presentations and libraries created inside a workspace are added to it.`;

interface Project {
  readonly directory: string;
  readonly name: string;
  readonly title: string;
  readonly packageManager: string;
  /** The workspace that the project is one of the packages of, if any. */
  readonly workspace: Workspace | null;
  readonly hasPrettier: boolean;
}

async function main() {
  const { positionals, values } = parseArgs({
    // Some package managers pass along the `--` that separates their own options
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    allowPositionals: true,
    options: {
      directory: { type: "string" },
      help: { type: "boolean", short: "h" },
      lib: { type: "boolean" },
      markdown: { type: "boolean" },
      prettier: { type: "boolean" },
      relay: { type: "string" },
      source: { type: "boolean" },
      theme: { type: "string" },
      workspace: { type: "boolean" },
    },
  });
  const {
    help,
    relay,
    lib: isLib = false,
    markdown: isMarkdown = false,
    prettier: hasPrettier = false,
    source: isSource = false,
    theme,
    workspace: isWorkspace = false,
  } = values;
  if (help) {
    console.log(HELP);
    return;
  }
  if (relay !== undefined) {
    if (isWorkspace || isLib || isSource || isMarkdown || theme !== undefined) {
      throw new Error(
        "--relay creates a relay on its own, so it can't be used with other options.",
      );
    }
    if (!isRelayPlatform(relay)) {
      throw new Error(`--relay must be one of ${RELAY_PLATFORMS.join(", ")}, not "${relay}".`);
    }
    await createRelay(positionals.join(" "), values.directory, relay);
    return;
  }
  if (isWorkspace && (isLib || theme !== undefined)) {
    throw new Error(
      "--workspace creates its own library, so it can't be used with --lib or --theme.",
    );
  }
  if (isLib && theme !== undefined) {
    throw new Error("--theme is only for presentations, so it can't be used with --lib.");
  }
  if (isSource && !isLib) {
    throw new Error("--source is only for libraries, so it needs to be used with --lib.");
  }
  if (isMarkdown && (isWorkspace || isLib || theme !== undefined)) {
    throw new Error(
      "--markdown is for a presentation of its own, so it can't be used with --workspace, --lib, or --theme.",
    );
  }
  if (theme !== undefined) {
    // Check that the theme exists before creating anything
    getLocalDirectory(theme);
  }

  const projectType = isWorkspace ? "workspace" : isLib ? "library" : "presentation";
  console.log(`This utility will help you create a new Presenter.js ${projectType}.\n`);

  // Use the name from the command, e.g. `npm create presenter my-presentation`, or ask for one
  const name = positionals.join(" ") || (await input(`${projectType} name: (${projectType}) `));
  const projectName = getPackageName(values.directory ?? name) || projectType;
  // Templates escape the title for the kind of file that it's written to
  const projectTitle = name.trim() || "Presentation";
  const projectDirectory = path.resolve(projectName);

  if (fs.existsSync(projectDirectory)) {
    throw new Error(`Directory '${projectName}' already exists.`);
  }

  const workspace = isWorkspace ? null : findWorkspace(projectDirectory);
  const packageManager = getPackageManager();
  const project: Project = {
    directory: projectDirectory,
    name: projectName,
    title: projectTitle,
    packageManager,
    workspace,
    hasPrettier,
  };

  console.log(`Creating a new Presenter.js ${projectType} in ${projectName}...`);
  let installedKey: string | null = null;
  if (isWorkspace) {
    createWorkspace(project);
  } else if (isLib) {
    createLibrary(project, isSource);
  } else {
    installedKey = createPresentation(project, theme, isMarkdown);
  }

  // Everything else is still set up if this fails, so the install can be run again by hand
  if (getDependencyKey(projectDirectory) !== installedKey) {
    console.log("Installing dependencies...");
    try {
      installPackages(packageManager, workspace?.root ?? projectDirectory);
    } catch (error) {
      console.error(`\n${error instanceof Error ? error.message : error}`);
      console.log(`\nCreated ${projectType} "${projectName}" at ${projectDirectory}, but its`);
      console.log("dependencies couldn't be installed. To try again, run:");
      console.log(`\n  $ cd ${projectName}`);
      console.log(`\n  $ ${packageManager} install\n`);
      process.exitCode = 1;
      return;
    }
  }

  console.log(
    `\n\x1b[32mSuccess! Created ${projectType} "${projectName}" at ${projectDirectory}\x1b[0m`,
  );
  if (isWorkspace) {
    console.log("\nTo create a presentation in your workspace, run:");
    console.log(`\n  $ cd ${projectName}`);
    console.log(`\n  $ ${packageManager} run new "My Presentation"\n`);
  } else if (isLib) {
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

const RELAY_PLATFORMS = ["cloudflare", "docker"] as const;
type RelayPlatform = (typeof RELAY_PLATFORMS)[number];

function isRelayPlatform(platform: string): platform is RelayPlatform {
  return RELAY_PLATFORMS.some((name) => name === platform);
}

/**
 * Creates a relay for live presentations, with a new secret. Its dependencies aren't installed
 * here, since it's deployed on its own, often with a different package manager or none.
 */
async function createRelay(
  nameArgument: string,
  directoryName: string | undefined,
  platform: RelayPlatform,
): Promise<void> {
  console.log(`This utility will help you create a relay for live Presenter.js presentations.\n`);
  const name = nameArgument || (await input("relay name: (presenter-relay) "));
  const projectName = getPackageName(directoryName ?? name) || "presenter-relay";
  const projectDirectory = path.resolve(projectName);
  if (fs.existsSync(projectDirectory)) {
    throw new Error(`Directory '${projectName}' already exists.`);
  }

  const relaySecret = randomBytes(24).toString("base64url");
  writeTemplate(`relay-${platform}`, projectDirectory, {
    projectName,
    projectTitle: name.trim() || "Presenter.js relay",
    relaySecret,
  });

  const secretFile = platform === "cloudflare" ? ".dev.vars" : ".env";
  console.log(`\n\x1b[32mSuccess! Created relay "${projectName}" at ${projectDirectory}\x1b[0m`);
  console.log(
    `\nIts secret is in ${secretFile}. Presentations use it to open rooms, so keep it private.`,
  );
  console.log(`\nTo deploy it, see ${projectName}/README.md.\n`);
}

/** Creates a workspace with a library, `common`, for the presentations that are added to it. */
function createWorkspace(project: Project): void {
  const { directory, packageManager } = project;
  writeTemplate("workspace", directory, {
    buildCommand: getRecursiveCommand(packageManager, "build"),
    packageManager,
    projectName: project.name,
    projectTitle: project.title,
    version,
  });
  writeFile(directory, "gitignore", readTemplate("gitignore"));
  writeFile(directory, "tsconfig.base.json", readTemplate("tsconfig.json"));

  // Every presentation uses the same versions of what the default one needs
  const { dependencies, devDependencies } = JSON.parse(
    readTemplate("presentation/package.json"),
  ) as PackageJson;
  writeWorkspaceConfig(packageManager, directory, { ...dependencies, ...devDependencies });
  if (project.hasPrettier) {
    addPrettier(directory);
  }

  // The library is in the same workspace as the presentations, so it can share its source directly
  const libraryDirectory = path.join(directory, "common");
  createLibrary(
    {
      ...project,
      directory: libraryDirectory,
      name: "common",
      workspace: findWorkspace(libraryDirectory),
      hasPrettier: false,
    },
    true,
  );
}

function createLibrary(project: Project, isSource: boolean): void {
  // Leave the title in the library's starter files, for the presentations that use them
  writeTemplate("lib", project.directory, { projectName: project.name });
  writeTemplate(isSource ? "lib-source" : "lib-built", project.directory, {
    projectName: project.name,
  });
  writeProjectFiles(project, ["src", "starter/src"]);
  useCatalog(project.directory, project.workspace);
}

/**
 * Creates a presentation, starting from a theme's starter files if there is one. Returns the
 * dependencies that were installed along the way, as from `getDependencyKey`, or null if none were.
 */
function createPresentation(
  project: Project,
  theme: string | undefined,
  isMarkdown: boolean,
): string | null {
  const { directory, packageManager, workspace } = project;
  const params = { projectName: project.name, projectTitle: project.title };
  writeTemplate("presentation", directory, params);
  writeProjectFiles(project, ["src"]);
  // Before the starter files, which can replace it
  updatePackage(directory, (projectPackage) => {
    projectPackage.scripts = {
      ...projectPackage.scripts,
      editor: getEditorCommand(packageManager),
    };
  });

  let installedKey: string | null = null;
  let themeDirectory: string | null = null;
  if (theme !== undefined) {
    const localDirectory = getLocalDirectory(theme);
    const isInWorkspace =
      workspace !== null &&
      localDirectory !== null &&
      findWorkspace(localDirectory)?.root === workspace.root;
    if (localDirectory !== null && !isPackage(localDirectory)) {
      // The theme only has starter files, so there's no library for the presentation to depend on
      themeDirectory = localDirectory;
    } else if (isInWorkspace) {
      // A library in the same workspace is linked to by name, so nothing needs installing yet
      themeDirectory = localDirectory;
      const { name } = readPackage(localDirectory);
      updatePackage(directory, (projectPackage) => {
        projectPackage.dependencies = {
          ...projectPackage.dependencies,
          [name!]: getWorkspaceVersion(packageManager),
        };
      });
    } else {
      try {
        themeDirectory = addTheme(packageManager, directory, theme);
      } catch (error) {
        // Without the library, there are no starter files to use, so the directory is removed for
        // the command to be run again
        fs.rmSync(directory, { recursive: true, force: true });
        throw error;
      }
      installedKey = getDependencyKey(directory);
    }
  }

  // A theme's starter files are used instead of the default ones, so it can leave any out
  const starterDirectory = themeDirectory === null ? null : path.join(themeDirectory, "starter");
  if (starterDirectory !== null && fs.existsSync(starterDirectory)) {
    copyTemplate(starterDirectory, directory, params);
  } else {
    if (theme !== undefined) {
      console.log(`\n${theme} doesn't have any starter files, so the default ones are used.`);
    }
    writeTemplate(isMarkdown ? "presentation-markdown" : "presentation-starter", directory, params);
  }
  if (themeDirectory !== null && isPackage(themeDirectory)) {
    addPeerDependencies(directory, themeDirectory);
  }
  useCatalog(directory, workspace);
  return installedKey;
}

/**
 * Adds the files that every project has, unless its workspace has them already for all of its
 * packages.
 */
function writeProjectFiles(project: Project, include: string[]): void {
  const { directory, workspace } = project;
  const includeText = `"include": [${include.map((entry) => JSON.stringify(entry)).join(", ")}]`;
  const basePath = workspace && path.join(workspace.root, "tsconfig.base.json");
  if (basePath !== null && fs.existsSync(basePath)) {
    const extendsPath = path.relative(directory, basePath).replaceAll("\\", "/");
    const tsconfig = `{\n  "extends": ${JSON.stringify(extendsPath)},\n  ${includeText}\n}\n`;
    writeFile(directory, "tsconfig.json", tsconfig);
  } else {
    const tsconfig = readTemplate("tsconfig.json").replace(/\n}\s*$/, `,\n  ${includeText}\n}\n`);
    writeFile(directory, "tsconfig.json", tsconfig);
  }

  if (workspace === null || !fs.existsSync(path.join(workspace.root, ".gitignore"))) {
    writeFile(directory, "gitignore", readTemplate("gitignore"));
  }
  if (workspace === null && project.packageManager === "pnpm") {
    writeFile(directory, "pnpm-workspace.yaml", PNPM_ALLOW_BUILDS);
  }
  if (project.hasPrettier) {
    addPrettier(directory);
  }
}

/**
 * Adds what a library needs the presentation to have, like `three` for a library of 3D objects.
 * Package managers don't install these for a library that's linked from a directory.
 */
function addPeerDependencies(projectDirectory: string, libraryDirectory: string): void {
  const { peerDependencies = {}, peerDependenciesMeta = {} } = readPackage(libraryDirectory);
  updatePackage(projectDirectory, (projectPackage) => {
    for (const [name, range] of Object.entries(peerDependencies)) {
      const isInstalled =
        projectPackage.dependencies?.[name] !== undefined ||
        projectPackage.devDependencies?.[name] !== undefined;
      if (!isInstalled && peerDependenciesMeta[name]?.optional !== true) {
        projectPackage.dependencies = { ...projectPackage.dependencies, [name]: range };
      }
    }
  });
}

function addPrettier(projectDirectory: string): void {
  writeTemplate("prettier", projectDirectory);
  updatePackage(projectDirectory, (projectPackage) => {
    projectPackage.scripts = { ...projectPackage.scripts, prettier: "prettier . --write" };
    projectPackage.devDependencies = { ...projectPackage.devDependencies, prettier: "^3.8.1" };
  });
}

/** Converts a name to one that's valid for both a package and a directory. */
function getPackageName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9._\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/^[._-]+/, "");
}

main().catch((error) => {
  console.error(`\n${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
