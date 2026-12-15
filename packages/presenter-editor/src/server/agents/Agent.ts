import type { PictureResult } from "./SlidePictures";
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
  /** Files in the directory that it runs in to leave alone, as patterns */
  readonly protectedFiles: string[];
  /** The guide to Presenter.js that the editor downloaded, if the agent doesn't have its own */
  readonly skillDirectory: string | null;
  /**
   * The editor's MCP server, with the tool to see slides, for an agent that's a command. Requests
   * to it need the token. It's null if the editor's address isn't known.
   */
  readonly pictureServer: { readonly url: string; readonly token: string } | null;
  /** Gets a picture of a slide from the editor, for agents that the editor runs itself */
  readonly drawSlide: (slide: number, build: number | null) => Promise<PictureResult>;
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

/** An API key that an agent uses, which is saved by the editor or set in its environment. */
export interface ApiKeyUse {
  readonly provider: ApiKeyProvider;
  /** The environment variable that has the key */
  readonly variable: string;
}

/** Either an agent that people install themselves, or one that the editor runs. */
export type Agent = CommandAgent | BuiltInAgent;

/**
 * An AI coding agent that people install and sign in to themselves. The editor only runs its
 * command, so it never sees how someone signs in, unless they choose to use an API key instead.
 * The command has to take what it needs from its arguments and input, and then write a line of
 * JSON for everything that happens.
 */
export interface CommandAgent {
  readonly kind: "command";
  readonly id: string;
  readonly name: string;
  readonly command: string;
  /** Where to find out how to install it */
  readonly installUrl: string;
  /** What it calls the accounts that people sign in to it with */
  readonly accountName: string;
  /**
   * An API key that it can use instead of an account, which it's given in its environment. Other
   * variables would be used over that one, so they're left out.
   */
  readonly apiKey: ApiKeyUse & { readonly overridingVariables: string[] };
  /** The environment variable for where it keeps its settings and sign-in */
  readonly configVariable: string;
  /** Where it keeps those if the variable isn't set, starting from the user's home directory */
  readonly defaultConfigDirectory: string;
  /** How to find out which models it has, without using any of them */
  readonly detailsCommand: {
    readonly arguments: string[];
    readonly input: string;
    parseEvent(event: unknown): AgentDetails | null;
  };
  /**
   * Whether the agent can keep commands from affecting anything else on this computer, which it
   * can't run any without.
   */
  canSandboxCommands(hasCommand: (name: string) => boolean): boolean;
  /** Nobody is asked before the agent does something, so these have to limit what it can do. */
  getArguments(task: AgentTask): string[];
  getInput(task: AgentTask): string;
  parseEvent(event: unknown): AgentOutput[];
}

/**
 * An agent that the editor runs itself, by sending requests to a provider's API with a key. It
 * can only use the tools that the editor gives it, so it can't run commands.
 */
export interface BuiltInAgent {
  readonly kind: "builtIn";
  readonly id: string;
  readonly name: string;
  readonly apiKey: ApiKeyUse;
  /** Lists its models, or throws an error that says what's wrong, like a key that isn't valid */
  getDetails(key: string): Promise<AgentDetails>;
  /** Deletes what it saved about a conversation, once the conversation is deleted. */
  forget(conversation: string): void;
  /** Works until it's done or stopped, and returns what went wrong if anything did. */
  run(
    task: AgentTask,
    key: string,
    signal: AbortSignal,
    onOutput: (output: Exclude<AgentOutput, { type: "error" }>) => void,
  ): Promise<string | null>;
}
