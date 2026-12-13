import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import { input } from "./cli";
import { writeTemplate } from "./templates";

async function main() {
  const args = process.argv.slice(2);
  const isLib = args.includes("--lib");
  const projectType = isLib ? "library" : "presentation";

  console.log(`This utility will help you create a new Presenter.js ${projectType}.\n`);

  // Use the name from the command, e.g. `npm create presenter my-presentation`, or ask for one
  const nameArgument = args.filter((arg) => !arg.startsWith("--")).join(" ");
  const name = nameArgument || (await input(`${projectType} name: (${projectType}) `));
  const projectName = getPackageName(name) || projectType;
  const projectTitle = name.replace(/["\\<>&]/g, "").trim() || "Presentation";
  const projectDirectory = path.resolve(projectName);

  if (fs.existsSync(projectDirectory)) {
    throw new Error(`Directory '${projectName}' already exists.`);
  }

  console.log(`Creating a new Presenter.js ${projectType} in ${projectName}...`);
  writeTemplate(isLib ? "lib" : "presentation", projectDirectory, { projectName, projectTitle });

  console.log("Installing dependencies...");
  const packageManager = getPackageManager();
  if (packageManager === "pnpm") {
    // pnpm fails to install Vite unless esbuild's install script is allowed
    fs.writeFileSync(
      path.join(projectDirectory, "pnpm-workspace.yaml"),
      "allowBuilds:\n  esbuild: true\n",
    );
  }
  execSync(`${packageManager} install`, { cwd: projectDirectory, stdio: "inherit" });

  console.log(
    `\n\x1b[32mSuccess! Created ${projectType} "${projectName}" at ${projectDirectory}\x1b[0m`,
  );
  console.log(`\nTo ${isLib ? "build" : "run"} your ${projectType}, run:`);
  console.log(`\n  $ cd ${projectName}`);
  console.log(`\n  $ ${packageManager} run ${isLib ? "build" : "serve"}\n`);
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

/** Returns the package manager that started this command, such as `pnpm` for `pnpm create`. */
function getPackageManager(): string {
  const userAgent = process.env["npm_config_user_agent"] ?? "";
  return /^(bun|pnpm|yarn)\//.exec(userAgent)?.[1] ?? "npm";
}

main().catch((error) => {
  console.error(`\n${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
