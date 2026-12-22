import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import { readPackage } from "./templates";

const USER_AGENT = process.env["npm_config_user_agent"] ?? "";

/** Returns the package manager that started this command, such as `pnpm` for `pnpm create`. */
export function getPackageManager(): string {
  return /^(bun|pnpm|yarn)\//.exec(USER_AGENT)?.[1] ?? "npm";
}

/** The version for a dependency on another package in the workspace. */
export function getWorkspaceVersion(packageManager: string): string {
  // npm and Yarn 1 link a workspace's packages by name, and don't understand `workspace:`
  return packageManager === "npm" || USER_AGENT.startsWith("yarn/1.") ? "*" : "workspace:*";
}

export function installPackages(packageManager: string, directory: string): void {
  execSync(`${packageManager} install`, { cwd: directory, stdio: "inherit" });
}

/**
 * Installs a project's packages along with a library, and returns the library's directory. The
 * library can be a package to download, or a path to one that's on this computer. A path is linked
 * rather than copied, so that changes to the library appear right away.
 */
export function addTheme(packageManager: string, projectDirectory: string, theme: string): string {
  const themeDirectory = getLocalDirectory(theme);
  let packageToAdd = theme;
  if (themeDirectory !== null) {
    const relativePath = path.relative(projectDirectory, themeDirectory).replaceAll("\\", "/");
    packageToAdd = packageManager === "yarn" ? `link:${relativePath}` : relativePath;
  }

  const previousNames = getDependencyNames(projectDirectory);
  execSync(`${packageManager} add ${JSON.stringify(packageToAdd)}`, {
    cwd: projectDirectory,
    stdio: "inherit",
  });

  const name = getDependencyNames(projectDirectory).find((name) => !previousNames.includes(name));
  if (name !== undefined) {
    // In a workspace, npm installs packages in the workspace's own node_modules
    for (let directory = projectDirectory; ; directory = path.dirname(directory)) {
      const libraryDirectory = path.join(directory, "node_modules", name);
      if (fs.existsSync(libraryDirectory)) {
        return libraryDirectory;
      }
      if (directory === path.dirname(directory)) {
        break;
      }
    }
  }
  throw new Error(`Could not install ${theme}.`);
}

/** Returns the directory of a theme that's on this computer, or null if it's one to download. */
export function getLocalDirectory(theme: string): string | null {
  if (!/^\.{1,2}(?=$|[/\\])/.test(theme) && !path.isAbsolute(theme)) {
    return null;
  }
  const directory = path.resolve(theme);
  if (!isPackage(directory) && !fs.existsSync(path.join(directory, "starter"))) {
    throw new Error(`There isn't a package or a starter directory at ${directory}.`);
  }
  return directory;
}

/** Whether a directory is a package, instead of a theme that only has starter files to copy. */
export function isPackage(directory: string): boolean {
  return fs.existsSync(path.join(directory, "package.json"));
}

function getDependencyNames(projectDirectory: string): string[] {
  return Object.keys(readPackage(projectDirectory).dependencies ?? {});
}

/** A command that runs a script in each of a workspace's packages that have it. */
export function getRecursiveCommand(packageManager: string, script: string): string {
  const commands: Record<string, string> = {
    bun: `bun run --filter '*' ${script}`,
    npm: `npm run ${script} --workspaces --if-present`,
    pnpm: `pnpm --recursive run ${script}`,
    yarn: `yarn workspaces foreach --all --exclude . run ${script}`,
  };
  return commands[packageManager] ?? commands["npm"]!;
}

/**
 * A command that opens the visual editor. It runs the latest version without installing it, since
 * the editor is downloaded once for everyone's presentations and updates itself.
 */
export function getEditorCommand(packageManager: string): string {
  const commands: Record<string, string> = {
    bun: "bunx presenter-editor",
    pnpm: "pnpm dlx presenter-editor",
  };
  // Without --yes, npx asks before it downloads, which is what running the script asked for
  return commands[packageManager] ?? "npx --yes presenter-editor";
}

/** npm needs an extra `--` to pass options along to the command. */
export function getCreateCommand(packageManager: string): string {
  return `${packageManager} create presenter my-presentation${packageManager === "npm" ? " --" : ""}`;
}
