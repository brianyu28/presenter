import {
  AgentSettings,
  combineAgentSettings,
  combineSettings,
  SettingsChanges,
  SettingsFiles,
  SettingsScope,
} from "../../shared/settings";
import { api } from "../api";
import type { Editor } from "../editor";
import { SettingsDialog, Versions } from "./SettingsDialog";

/** The editor's settings. */
export class SettingsController {
  files: SettingsFiles = {
    global: { path: "", settings: {} },
    project: { path: "", settings: {} },
  };
  /** What's running, which only changes when the editor restarts */
  private versions: Versions | null = null;
  readonly dialog = new SettingsDialog({
    getFiles: () => this.files,
    getVersions: () => this.versions,
    getAgents: () => this.editor.agents.all,
    onChange: (scope, changes) => this.change(scope, changes),
    onAgentsChange: () => this.editor.agents.load(),
  });

  constructor(private readonly editor: Editor) {}

  get current(): ReturnType<typeof combineSettings> {
    return combineSettings(this.files);
  }

  async load(): Promise<void> {
    try {
      this.files = await api.getSettings();
    } catch (error) {
      this.editor.messages.showError(error);
    }
    this.editor.onSettingsChange();
  }

  async open(): Promise<void> {
    // The files could have been changed by hand
    await this.load();
    this.versions ??= await api.getVersions().catch(() => null);
    this.dialog.open();
    // An agent could have been installed or signed in to since
    void this.editor.agents.load();
  }

  async change(scope: SettingsScope, changes: SettingsChanges): Promise<void> {
    const getDirectories = () =>
      this.editor.agents.all.map(({ id }) => combineAgentSettings(this.files, id).configDirectory);
    const directories = getDirectories();
    try {
      this.files = await api.changeSettings({ scope, changes });
    } catch (error) {
      this.editor.messages.showError(error);
    }
    this.editor.onSettingsChange();
    if (getDirectories().join("\n") !== directories.join("\n")) {
      // Another profile can have a different account and models
      await this.editor.agents.load();
    }
  }

  /** Changes settings wherever they're already set, so that the change has an effect. */
  async save(changes: Omit<SettingsChanges, "agents">): Promise<void> {
    const { settings } = this.files.project;
    const isInProject = Object.keys(changes).some((key) => key in settings);
    await this.change(isInProject ? "project" : "global", changes);
  }

  async saveForAgent(changes: Partial<AgentSettings>, agent: string | undefined): Promise<void> {
    if (agent === undefined) {
      return;
    }
    const settings = this.files.project.settings.agents?.[agent] ?? {};
    const isInProject = Object.keys(changes).some((key) => key in settings);
    await this.change(isInProject ? "project" : "global", {
      agents: { [agent]: changes },
    });
  }
}
