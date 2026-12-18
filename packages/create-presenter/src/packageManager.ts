import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

/** Returns the package manager that started this command, such as `pnpm` for `pnpm create`. */
export function getPackageManager(): string {
  const userAgent = process.env["npm_config_user_agent"] ?? "";
  return /^(bun|pnpm|yarn)\//.exec(userAgent)?.[1] ?? "npm";
}

export function installPackages(packageManager: string, projectDirectory: string): void {
  execSync(`${packageManager} install`, { cwd: projectDirectory, stdio: "inherit" });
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
  if (name === undefined) {
    throw new Error(`Could not install ${theme}.`);
  }
  const libraryDirectory = path.join(projectDirectory, "node_modules", name);
  addPeerDependencies(packageManager, projectDirectory, libraryDirectory);
  return libraryDirectory;
}

/**
 * Installs what a library needs the presentation to have, like `three` for a library of 3D
 * objects. Package managers don't install these for a library that's linked from a directory.
 */
function addPeerDependencies(
  packageManager: string,
  projectDirectory: string,
  libraryDirectory: string,
): void {
  const library = JSON.parse(fs.readFileSync(path.join(libraryDirectory, "package.json"), "utf8"));
  const peers: Record<string, string> = library.peerDependencies ?? {};
  const meta: Record<string, { optional?: boolean }> = library.peerDependenciesMeta ?? {};
  const installed = getDependencyNames(projectDirectory);
  const missing = Object.entries(peers).filter(
    ([name]) => !installed.includes(name) && meta[name]?.optional !== true,
  );
  if (missing.length > 0) {
    const packages = missing.map(([name, range]) => JSON.stringify(`${name}@${range}`));
    execSync(`${packageManager} add ${packages.join(" ")}`, {
      cwd: projectDirectory,
      stdio: "inherit",
    });
  }
}

/** Returns the directory of a library that's on this computer, or null if it's one to download. */
export function getLocalDirectory(theme: string): string | null {
  if (!/^\.{1,2}(?=$|[/\\])/.test(theme) && !path.isAbsolute(theme)) {
    return null;
  }
  const directory = path.resolve(theme);
  if (!fs.existsSync(path.join(directory, "package.json"))) {
    throw new Error(`There isn't a package at ${directory}.`);
  }
  return directory;
}

function getDependencyNames(projectDirectory: string): string[] {
  const packagePath = path.join(projectDirectory, "package.json");
  return Object.keys(JSON.parse(fs.readFileSync(packagePath, "utf8")).dependencies ?? {});
}

/** Whether a project is one of the packages in a pnpm workspace that a parent directory defines. */
export function isInPnpmWorkspace(projectDirectory: string): boolean {
  try {
    const packages = JSON.parse(
      execSync("pnpm list --recursive --depth -1 --json", {
        cwd: projectDirectory,
        stdio: ["ignore", "pipe", "ignore"],
      }).toString(),
    ) as { path: string }[];
    const directory = fs.realpathSync(projectDirectory);
    return (
      packages.length > 1 &&
      packages.some((workspacePackage) => workspacePackage.path === directory)
    );
  } catch {
    return false;
  }
}
