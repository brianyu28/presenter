import { AgentDetails, ApiKeyProvider, Attachment } from "../../shared/protocol";

/** What to ask an agent to do. */
export interface AgentTask {
  readonly prompt: string;
  /** What the agent should know about its situation, whatever the prompt is */
  readonly guidance: string;
  /** A PNG in base 64 */
  readonly image: string | null;
  readonly attachments: Attachment[];
  /** Identifies an earlier conversation to continue */
  readonly conversation: string | null;
  /** The ID of a model, or null for whichever the agent usually uses */
  readonly model: string | null;
  readonly effort: string | null;
  /** Whether it can run commands, as long as they can't affect anything else on the computer */
  readonly canRunCommands: boolean;
  /** The presentation's directory, which the agent runs in */
  readonly directory: string;
  /** Directories that the agent can change, besides the one that it runs in */
  readonly editableDirectories: string[];
  /** Other directories that the agent can read, but has to leave alone */
  readonly readableDirectories: string[];
  /** Files in the directories that it can change to leave alone, as patterns */
  readonly protectedFiles: string[];
  /** The guide to Presenter.js that the editor downloaded, if the agent doesn't have its own */
  readonly skillDirectory: string | null;
  /**
   * The editor's MCP server, with the tool to see slides. Requests to it need the token. It's null
   * if the editor's address isn't known.
   */
  readonly pictureServer: { readonly url: string; readonly token: string } | null;
}

/** Something that an agent says about its progress. */
export type AgentOutput =
  | { readonly type: "conversation"; readonly id: string }
  /** More of what it's saying to the user */
  | { readonly type: "text"; readonly text: string }
  /**
   * What it's started to do, like "Reading TitleSlide.ts", with more about it, like a command. It's
   * "Thinking" once a tool has finished, until it does something else.
   */
  | { readonly type: "activity"; readonly text: string; readonly detail?: string }
  | { readonly type: "error"; readonly message: string };

/** An API key that an agent can use, which is saved by the editor or set in its environment. */
export interface ApiKeyUse {
  readonly provider: ApiKeyProvider;
  /** The environment variable that the editor uses a key from, if none is saved */
  readonly variable: string;
}

/**
 * An AI coding agent that people install and sign in to themselves. The editor only runs its
 * command, so it never sees how someone signs in, unless they choose to use an API key instead.
 * The editor and the command talk in lines of JSON.
 */
export interface Agent {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  /** Where to find out how to install it */
  readonly installUrl: string;
  /** What it calls the accounts that people sign in to it with */
  readonly accountName: string;
  /** Whose models it uses, like "Claude", for saying who it couldn't reach */
  readonly serviceName: string;
  /** An API key that it can use instead of an account */
  readonly apiKey: ApiKeyUse;
  /** The environment variable for where it keeps its settings and sign-in */
  readonly configVariable: string;
  /** Where it keeps those if the variable isn't set, starting from the user's home directory */
  readonly defaultConfigDirectory: string;
  /**
   * Whether it always runs commands, like an agent that reads files with them. Otherwise it only
   * runs them if people choose to.
   */
  readonly needsCommands: boolean;
  /** Whether the agent can keep commands from affecting anything else on this computer */
  canSandboxCommands(hasCommand: (name: string) => boolean): boolean;
  /** Where it finds skills that people install, from its profile folder and the presentation */
  getSkillDirectories(configDirectory: string, root: string): string[];
  /** Asks it which models it has and who's signed in, without using any of them */
  getDetails(key: string | null): Exchange<AgentDetails>;
  /** Nobody is asked before the agent does something, so this has to limit what it can do. */
  run(task: AgentTask, key: string | null): Exchange<AgentOutput>;
}

/** What to do after an agent's command starts, or after it says something. */
export interface Step<T> {
  /** What it's done, or found out */
  readonly results?: readonly T[];
  /** Messages to give it, each as a line of JSON */
  readonly send?: readonly object[];
  /** Whether that's all that it's given, which some commands wait for before they finish */
  readonly end?: boolean;
}

/** How to run an agent's command, and what to say to it. */
export interface Exchange<T> {
  readonly arguments: readonly string[];
  /** Variables to set in its environment, where undefined leaves one out */
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly start: Step<T>;
  /** Takes in a line of JSON that it wrote */
  read(message: unknown): Step<T>;
}
