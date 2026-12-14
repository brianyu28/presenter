import { execFile } from "child_process";
import { createHash } from "crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from "fs";
import { writeFile } from "fs/promises";
import { homedir } from "os";
import path from "path";
import { promisify } from "util";

import { toRecord } from "../../shared/settings";

/** Lists the skills that `npx skills add presenter.js.org` installs */
const INDEX_URL = "https://presenter.js.org/.well-known/agent-skills/index.json";
const SKILL_NAME = "presenter";
const DOWNLOAD_TIMEOUT = 5000;

/**
 * Gets the guide to Presenter.js that's published for agents, for anyone who hasn't installed it.
 * Each version is kept outside of the presentation, and is only downloaded once.
 */
export class SkillStore {
  private readonly directory = path.join(
    process.env["XDG_CACHE_HOME"] || path.join(homedir(), ".cache"),
    "presenter-editor",
    "skill",
  );
  private download: Promise<string | null> | null = null;

  /** Returns the directory that the guide is in, or null if there's no way to get it. */
  async getDirectory(): Promise<string | null> {
    this.download ??= this.update().catch(() => null);
    const directory = await this.download;
    if (directory === null) {
      // It might work next time, such as once there's an internet connection
      this.download = null;
    }
    return directory ?? this.getSavedDirectory();
  }

  private async update(): Promise<string> {
    const index = toRecord(await (await download(INDEX_URL)).json());
    const skills = Array.isArray(index["skills"]) ? index["skills"].map(toRecord) : [];
    const skill = skills.find(({ name, type }) => name === SKILL_NAME && type === "archive");
    const digest = /^sha256:([0-9a-f]{64})$/.exec(String(skill?.["digest"]))?.[1];
    if (skill === undefined || digest === undefined) {
      throw new Error("The skill isn't listed.");
    }
    const directory = path.join(this.directory, digest);
    if (existsSync(directory)) {
      return directory;
    }

    const url = new URL(String(skill["url"]), INDEX_URL);
    const archive = Buffer.from(await (await download(url)).arrayBuffer());
    if (createHash("sha256").update(archive).digest("hex") !== digest) {
      throw new Error("The skill isn't what was listed.");
    }
    mkdirSync(this.directory, { recursive: true });
    const archivePath = path.join(this.directory, "skill.tar.gz");
    await writeFile(archivePath, archive);
    // Only has the final name once it's complete
    const temporaryDirectory = mkdtempSync(path.join(this.directory, ".new-"));
    await promisify(execFile)("tar", ["-xzf", archivePath, "-C", temporaryDirectory]);
    renameSync(temporaryDirectory, directory);
    rmSync(archivePath);
    return directory;
  }

  /** Returns the latest version that's already been downloaded. */
  private getSavedDirectory(): string | null {
    if (!existsSync(this.directory)) {
      return null;
    }
    const directories = readdirSync(this.directory)
      .filter((name) => /^[0-9a-f]{64}$/.test(name))
      .map((name) => path.join(this.directory, name))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    return directories[0] ?? null;
  }
}

async function download(url: string | URL): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT) });
  if (!response.ok) {
    throw new Error(`${url} responded with ${response.status}.`);
  }
  return response;
}
