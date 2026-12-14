import { AgentDetails } from "../../shared/protocol";

/** What to ask an agent to do. */
export interface AgentTask {
  readonly prompt: string;
  /** What the agent should know about its situation, whatever the prompt is */
  readonly guidance: string;
  /** A PNG in base 64 */
  readonly image: string | null;
  /** Identifies an earlier conversation to continue */
  readonly conversation: string | null;
  /** The ID of a model, or null for whichever the agent usually uses */
  readonly model: string | null;
  readonly effort: string | null;
  /** Whether it can run commands, as long as they can't affect anything else on the computer */
  readonly canRunCommands: boolean;
  /** Directories that the agent can change, besides the one that it runs in */
  readonly editableDirectories: string[];
  /** Other directories that the agent can read, but has to leave alone */
  readonly readableDirectories: string[];
  /** Files in the directory that it runs in to leave alone, as patterns */
  readonly protectedFiles: string[];
}

/** Something that an agent says about its progress. */
export type AgentOutput =
  | { readonly type: "conversation"; readonly id: string }
  /** More of what it's saying to the user */
  | { readonly type: "text"; readonly text: string }
  /** What it's started to do, like "Reading TitleSlide.ts" */
  | { readonly type: "activity"; readonly text: string }
  | { readonly type: "error"; readonly message: string };

/**
 * An AI coding agent that people install and sign in to themselves. The editor only runs its
 * command, so it never sees how someone signs in. The command has to take what it needs from its
 * arguments and input, and then write a line of JSON for everything that happens.
 */
export interface Agent {
  readonly id: string;
  readonly name: string;
  readonly command: string;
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
