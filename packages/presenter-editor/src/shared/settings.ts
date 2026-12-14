/** What to use an agent with. */
export interface AgentSettings {
  /** Where the agent keeps its own settings and sign-in, or empty for where it usually does */
  readonly configDirectory: string;
  readonly model: string;
  readonly effort: string;
  readonly canRunCommands: boolean;
}

export interface Settings {
  /** Whether builds play when they're gone to, instead of only showing how they end */
  readonly playBuilds: boolean;
  /** Which key sends a message. The other one starts a new line. */
  readonly sendKey: "enter" | "shift+enter";
  readonly showTimeline: boolean;
  /** In pixels */
  readonly timelineHeight: number;
  /** The ID of the agent to start conversations with, or empty for the first that's installed */
  readonly agent: string;
  /** Settings for each agent, by its ID */
  readonly agents: Readonly<Record<string, Partial<AgentSettings>>>;
}

/** Settings as they are in a file, which only has the ones that were chosen. */
export type SavedSettings = Partial<Settings>;

/** Changes to a file's settings. Null goes back to not having chosen one. */
export type SettingsChanges = {
  readonly [K in keyof Omit<Settings, "agents">]?: Settings[K] | null;
} & {
  readonly agents?: Readonly<
    Record<string, { readonly [K in keyof AgentSettings]?: AgentSettings[K] | null }>
  >;
};

/** Which presentations a file's settings are for. */
export type SettingsScope = "global" | "project";

export type SettingsFiles = Readonly<
  Record<SettingsScope, { readonly path: string; readonly settings: SavedSettings }>
>;

/** What an agent uses for a model or an effort level that hasn't been chosen. */
export const DEFAULT_CHOICE = "default";

const DEFAULT_SETTINGS: Omit<Settings, "agents"> = {
  playBuilds: true,
  sendKey: "enter",
  showTimeline: true,
  timelineHeight: 212,
  agent: "",
};
const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  configDirectory: "",
  model: DEFAULT_CHOICE,
  effort: DEFAULT_CHOICE,
  canRunCommands: true,
};

/** Combines settings, where a presentation's own ones are used over the ones for all of them. */
export function combineSettings({ global, project }: SettingsFiles): Omit<Settings, "agents"> {
  return { ...DEFAULT_SETTINGS, ...global.settings, ...project.settings };
}

export function combineAgentSettings(files: SettingsFiles, agent: string): AgentSettings {
  return {
    ...DEFAULT_AGENT_SETTINGS,
    ...files.global.settings.agents?.[agent],
    ...files.project.settings.agents?.[agent],
  };
}

/** Leaves out anything that isn't a setting, since people can edit the files themselves. */
export function parseSettings(value: unknown): SavedSettings {
  const { agent, agents, playBuilds, sendKey, showTimeline, timelineHeight } = toRecord(value);
  return {
    ...(typeof playBuilds === "boolean" && { playBuilds }),
    ...((sendKey === "enter" || sendKey === "shift+enter") && { sendKey }),
    ...(typeof showTimeline === "boolean" && { showTimeline }),
    ...(typeof timelineHeight === "number" && { timelineHeight }),
    ...(typeof agent === "string" && { agent }),
    agents: Object.fromEntries(
      Object.entries(toRecord(agents)).map(([id, value]) => [id, parseAgentSettings(value)]),
    ),
  };
}

function parseAgentSettings(value: unknown): Partial<AgentSettings> {
  const { canRunCommands, configDirectory, effort, model } = toRecord(value);
  return {
    ...(typeof configDirectory === "string" && { configDirectory }),
    ...(typeof model === "string" && { model }),
    ...(typeof effort === "string" && { effort }),
    ...(typeof canRunCommands === "boolean" && { canRunCommands }),
  };
}

export function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
