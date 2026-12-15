import path from "path";

import { PICTURE_TOOL_NAME } from "./pictureTool";

/** Why an agent couldn't reply, as far as the editor can tell. */
export type FailureKind =
  | "signIn"
  | "apiKey"
  | "credits"
  | "usageLimit"
  | "rateLimit"
  | "tooLong"
  | "replyTooLong"
  | "connection"
  | "server";

/**
 * Explains why an agent couldn't reply, from what kind of problem it was and the agent's own
 * message, which is often about its own commands rather than the editor.
 */
export function describeFailure(
  agent: { readonly name: string; readonly command: string; readonly serviceName: string },
  kind: FailureKind | null,
  text: string,
): string {
  const said = text === "" ? "" : ` ${agent.name} said “${text}”.`;
  switch (kind) {
    case "apiKey":
      return `${agent.name} didn’t accept the API key. Check it in the settings.`;
    case "signIn":
      return `${agent.name} isn’t signed in. Run ${agent.command} in a terminal to sign in, then try again.`;
    case "credits":
      return `This account doesn’t have enough credits.${said}`;
    case "usageLimit":
      return `You’ve reached a usage limit for ${agent.serviceName}.${said}`;
    case "rateLimit":
      return `${agent.serviceName} is getting too many requests right now. Try again in a moment.`;
    case "tooLong":
      return "This conversation is too long to continue. Start a new conversation instead.";
    case "replyTooLong":
      return "The reply was too long, so it was cut off. Try asking for less at once.";
    case "connection":
      return `${agent.name} couldn’t connect. Check your internet connection, then try again.`;
    case "server":
      return `${agent.serviceName} is having problems right now. Try again in a moment.${said}`;
    case null:
      return text === "" ? `${agent.name} stopped before it finished.` : text;
  }
}

/** What an agent is doing, which every agent describes the same way. */
export type Activity = { readonly text: string; readonly detail?: string };

export const THINKING: Activity = { text: "Thinking" };

export function describeReading(file: unknown): Activity {
  return { text: `Reading ${getFileName(file)}` };
}

export function describeEditing(file: unknown): Activity {
  return { text: `Editing ${getFileName(file)}` };
}

export function describeSearching(pattern: unknown): Activity {
  return {
    text: "Searching the code",
    ...(typeof pattern === "string" && pattern !== "" ? { detail: pattern } : {}),
  };
}

/** Says what a command does, in the agent's own words if it gave any. */
export function describeCommand(command: string, description?: unknown): Activity {
  return {
    text: typeof description === "string" && description !== "" ? description : "Running a command",
    ...(command === "" ? {} : { detail: command }),
  };
}

/** Describes using one of the editor's tools, or one of the agent's own that it calls by name. */
export function describeTool(name: string, input: Record<string, unknown>): Activity {
  return name === PICTURE_TOOL_NAME
    ? { text: `Looking at slide ${String(input["slide"])}` }
    : { text: `Using ${name}` };
}

function getFileName(file: unknown): string {
  return typeof file === "string" && file !== "" ? path.basename(file) : "a file";
}
