/** How an agent signs in: with the person's account for it, or with an API key from the editor. */
export type SignIn = "account" | "apiKey";

/** What to use an agent with. */
export interface AgentSettings {
  /** Where the agent keeps its own settings and sign-in, or empty for where it usually does */
  readonly configDirectory: string;
  /** Only for agents that can use either */
  readonly signIn: SignIn;
  readonly model: string;
  readonly effort: string;
  readonly canRunCommands: boolean;
}

/** Whether the editor is light or dark, or follows the system. */
export type Appearance = "system" | "light" | "dark";

/** The agent setting that means not to use one, which is also what an empty one means. */
export const NO_AGENT = "none";

export interface Settings {
  readonly appearance: Appearance;
  /** Whether builds play when they're gone to, instead of only showing how they end */
  readonly playBuilds: boolean;
  /** Whether the Code panel uses Vim's keys */
  readonly vimKeys: boolean;
  /**
   * How many of a conversation's latest turns that changed files keep what they changed, so that
   * they can be undone. Older turns only say which files they changed, which keeps saving small.
   */
  readonly keepChanges: number | "all";
  /** Which key sends a message. The other one starts a new line. */
  readonly sendKey: "enter" | "shift+enter";
  readonly showTimeline: boolean;
  /** In pixels */
  readonly timelineHeight: number;
  /** Whether the list of slides is shown */
  readonly showSlides: boolean;
  /** Whether the panel next to the slide, with properties, prompts, and code, is shown */
  readonly showPanel: boolean;
  /** In pixels */
  readonly panelWidth: number;
  /** Whether the box to ask for a change is shown over the slide */
  readonly showComposer: boolean;
  /** The ID of the agent to start conversations with, or empty or `NO_AGENT` for none */
  readonly agent: string;
  /** Settings for each agent, by its ID */
  readonly agents: Readonly<Record<string, Partial<AgentSettings>>>;
  /**
   * Times in a video where someone heard something, to line animations up with, by the `src` of
   * its soundtrack. Each is in milliseconds since the video started.
   */
  readonly markers: Readonly<Record<string, readonly number[]>>;
}

/** Settings as they are in a file, which only has the ones that were chosen. */
export type SavedSettings = Partial<Settings>;

/** Changes to a file's settings. Null goes back to not having chosen one. */
export type SettingsChanges = {
  readonly [K in keyof Omit<Settings, "agents" | "markers">]?: Settings[K] | null;
} & {
  readonly markers?: Readonly<Record<string, readonly number[] | null>>;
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

const DEFAULT_SETTINGS: Omit<Settings, "agents" | "markers"> = {
  appearance: "system",
  playBuilds: true,
  vimKeys: false,
  keepChanges: 1,
  sendKey: "enter",
  showTimeline: true,
  timelineHeight: 212,
  showSlides: true,
  showPanel: true,
  panelWidth: 320,
  showComposer: true,
  agent: "",
};
const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  configDirectory: "",
  signIn: "account",
  model: DEFAULT_CHOICE,
  effort: DEFAULT_CHOICE,
  canRunCommands: true,
};

/** Combines settings, where a presentation's own ones are used over the ones for all of them. */
export function combineSettings({
  global,
  project,
}: SettingsFiles): Omit<Settings, "agents" | "markers"> {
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
  const { agent, agents, keepChanges, playBuilds, sendKey, showTimeline, timelineHeight } =
    toRecord(value);
  const layout = toRecord(value);
  const { appearance } = layout;
  return {
    ...((appearance === "system" || appearance === "light" || appearance === "dark") && {
      appearance,
    }),
    ...(typeof playBuilds === "boolean" && { playBuilds }),
    ...(typeof layout.vimKeys === "boolean" && { vimKeys: layout.vimKeys }),
    ...((keepChanges === "all" ||
      (typeof keepChanges === "number" && Number.isInteger(keepChanges) && keepChanges >= 0)) && {
      keepChanges,
    }),
    ...((sendKey === "enter" || sendKey === "shift+enter") && { sendKey }),
    ...(typeof showTimeline === "boolean" && { showTimeline }),
    ...(typeof layout.showSlides === "boolean" && { showSlides: layout.showSlides }),
    ...(typeof layout.showPanel === "boolean" && { showPanel: layout.showPanel }),
    ...(typeof layout.panelWidth === "number" && { panelWidth: layout.panelWidth }),
    ...(typeof layout.showComposer === "boolean" && { showComposer: layout.showComposer }),
    ...(typeof timelineHeight === "number" && { timelineHeight }),
    // Codex replaced the agent that the editor ran itself with an OpenAI API key
    ...(typeof agent === "string" && { agent: agent === "openai" ? "codex" : agent }),
    agents: Object.fromEntries(
      Object.entries(toRecord(agents)).map(([id, value]) => [id, parseAgentSettings(value)]),
    ),
    markers: Object.fromEntries(
      Object.entries(toRecord(layout.markers)).map(([src, times]) => [
        src,
        Array.isArray(times) ? times.filter((time) => typeof time === "number") : [],
      ]),
    ),
  };
}

function parseAgentSettings(value: unknown): Partial<AgentSettings> {
  const { canRunCommands, configDirectory, effort, model, signIn } = toRecord(value);
  return {
    ...(typeof configDirectory === "string" && { configDirectory }),
    ...((signIn === "account" || signIn === "apiKey") && { signIn }),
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
