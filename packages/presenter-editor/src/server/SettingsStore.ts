import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { homedir } from "os";
import path from "path";

import {
  parseSettings,
  SettingsChanges,
  SettingsFiles,
  SettingsScope,
  toRecord,
} from "../shared/settings";
import { EditorError } from "./EditorError";

export const PROJECT_SETTINGS_FILE = "presenter-editor.json";

/** Reads and changes the editor's settings, which are for one presentation or all of them. */
export class SettingsStore {
  private readonly paths: Record<SettingsScope, string>;

  constructor(root: string) {
    const configDirectory = process.env["XDG_CONFIG_HOME"] || path.join(homedir(), ".config");
    this.paths = {
      global: path.join(configDirectory, "presenter-editor", "settings.json"),
      project: path.join(root, PROJECT_SETTINGS_FILE),
    };
  }

  /** Reads the files each time, since they can be changed by hand. */
  getFiles(): SettingsFiles {
    const getFile = (scope: SettingsScope) => ({
      path: this.paths[scope],
      settings: parseSettings(this.read(scope)),
    });
    return { global: getFile("global"), project: getFile("project") };
  }

  /** Changes some settings, and leaves anything else in the file as it is. */
  change(scope: SettingsScope, changes: SettingsChanges): SettingsFiles {
    const file = this.paths[scope];
    const settings = mergeChanges(this.read(scope), changes);
    if (Object.keys(settings).length === 0) {
      rmSync(file, { force: true });
      return this.getFiles();
    }
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
    return this.getFiles();
  }

  private read(scope: SettingsScope): Record<string, unknown> {
    const file = this.paths[scope];
    if (!existsSync(file)) {
      return {};
    }
    try {
      return toRecord(JSON.parse(readFileSync(file, "utf8")));
    } catch (cause) {
      throw new EditorError(`The settings in ${file} aren’t valid JSON.`, { cause });
    }
  }
}

/**
 * Merges objects inside each other, and removes anything that's null or that ends up empty. Lists
 * replace what was there.
 */
function mergeChanges(value: Record<string, unknown>, changes: object): Record<string, unknown> {
  const result = { ...value };
  for (const [key, change] of Object.entries(changes)) {
    if (change === null) {
      delete result[key];
    } else if (typeof change === "object" && !Array.isArray(change)) {
      const merged = mergeChanges(toRecord(result[key]), change);
      if (Object.keys(merged).length > 0) {
        result[key] = merged;
      } else {
        delete result[key];
      }
    } else {
      result[key] = change;
    }
  }
  return result;
}
