import path from "path";

import { AgentDetails } from "../../shared/protocol";
import { DEFAULT_CHOICE } from "../../shared/settings";
import { Agent, AgentOutput } from "./Agent";

/** The parts of Claude Code's events that matter here. */
interface ClaudeEvent {
  readonly type: string;
  readonly subtype?: string;
  readonly session_id?: string;
  readonly message?: { readonly content?: ContentBlock[] };
  readonly event?: {
    readonly type: string;
    readonly content_block?: ContentBlock;
    readonly delta?: { readonly type: string; readonly text?: string };
  };
  readonly is_error?: boolean;
  readonly result?: string;
  readonly errors?: string[];
}

interface ContentBlock {
  readonly type: string;
  readonly name?: string;
  readonly input?: Record<string, unknown>;
}

/** What Claude Code says about itself when an app that runs it connects. */
interface ConnectionEvent {
  readonly type: string;
  readonly response?: {
    readonly response?: {
      readonly account?: {
        readonly email?: string;
        readonly tokenSource?: string;
      };
      readonly models?: {
        readonly value: string;
        readonly displayName: string;
        readonly description?: string;
        readonly overflow?: boolean;
        readonly supportedEffortLevels?: string[];
      }[];
    };
  };
}

const TOOLS = ["Read", "Edit", "Write", "Glob", "Grep", "Skill"];
/**
 * Only lets commands change files that could be edited anyway, and keeps them from using the
 * network. If that's not possible on this computer, then Claude Code doesn't start.
 */
const COMMAND_SETTINGS = {
  sandbox: {
    enabled: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    failIfUnavailable: true,
  },
};
const COMMON_ARGUMENTS = [
  "--print",
  "--input-format=stream-json",
  "--output-format=stream-json",
  "--verbose",
  "--strict-mcp-config",
];

export const claudeCode: Agent = {
  id: "claude-code",
  name: "Claude Code",
  command: "claude",

  configVariable: "CLAUDE_CONFIG_DIR",
  defaultConfigDirectory: ".claude",

  detailsCommand: {
    arguments: [...COMMON_ARGUMENTS, "--no-session-persistence"],
    input: `${JSON.stringify({
      type: "control_request",
      request_id: "details",
      request: { subtype: "initialize" },
    })}\n`,
    parseEvent(event): AgentDetails | null {
      const { response, type } = event as ConnectionEvent;
      if (type !== "control_response") {
        return null;
      }
      const { account, models = [] } = response?.response ?? {};
      return {
        // It also says what plan this is, but that can be from before the plan was changed
        account: account?.email ?? (account?.tokenSource === "none" ? null : "Signed in"),
        models: models.map((model) => ({
          id: model.value,
          name: model.value === DEFAULT_CHOICE ? "Default" : model.displayName,
          description: model.description ?? "",
          efforts: model.supportedEffortLevels ?? [],
          isMinor: model.overflow === true,
        })),
      };
    },
  },

  canSandboxCommands: (hasCommand) =>
    process.platform === "darwin" ||
    (process.platform === "linux" && hasCommand("bwrap") && hasCommand("socat")),

  getArguments: ({
    canRunCommands,
    conversation,
    editableDirectories,
    effort,
    guidance,
    model,
    protectedFiles,
    readableDirectories,
  }) => [
    ...COMMON_ARGUMENTS,
    "--include-partial-messages",
    "--permission-mode=acceptEdits",
    `--tools=${[...TOOLS, ...(canRunCommands ? ["Bash"] : [])].join(",")}`,
    ...(canRunCommands ? [`--settings=${JSON.stringify(COMMAND_SETTINGS)}`] : []),
    `--append-system-prompt=${guidance}`,
    ...(conversation === null ? [] : [`--resume=${conversation}`]),
    ...(model === null ? [] : [`--model=${model}`]),
    ...(effort === null ? [] : [`--effort=${effort}`]),
    ...editableDirectories.map((directory) => `--add-dir=${directory}`),
    "--allowed-tools=Read(node_modules/**)",
    ...readableDirectories.flatMap((directory) => [
      `--allowed-tools=Read(${getRulePath(directory)})`,
      `--disallowed-tools=Edit(${getRulePath(directory)})`,
    ]),
    ...protectedFiles.map((pattern) => `--disallowed-tools=Edit(${pattern})`),
  ],

  getInput: ({ image, prompt }) => {
    const content = [
      { type: "text", text: prompt },
      ...(image === null
        ? []
        : [{ type: "image", source: { type: "base64", media_type: "image/png", data: image } }]),
    ];
    return `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`;
  },

  parseEvent(event) {
    const {
      errors,
      event: part,
      is_error,
      message,
      result,
      session_id,
      subtype,
      type,
    } = event as ClaudeEvent;
    if (type === "system" && subtype === "init" && session_id !== undefined) {
      return [{ type: "conversation", id: session_id }];
    }
    if (type === "stream_event") {
      if (part?.type === "content_block_start" && part.content_block?.type === "text") {
        return [{ type: "text", text: "\n\n" }];
      }
      return part?.delta?.type === "text_delta"
        ? [{ type: "text", text: part.delta.text ?? "" }]
        : [];
    }
    if (type === "assistant") {
      return (message?.content ?? [])
        .filter((block) => block.type === "tool_use")
        .map((block): AgentOutput => ({ type: "activity", text: describeTool(block) }));
    }
    if (type === "result" && (is_error || subtype !== "success")) {
      const reason = result || errors?.join(" ") || "Claude Code stopped before it finished.";
      return [{ type: "error", message: reason }];
    }
    return [];
  },
};

/** Returns everything in a directory as it's written in a rule, where `/` isn't the root. */
function getRulePath(directory: string): string {
  return `/${directory.split(path.sep).join("/")}/**`;
}

function describeTool({ input, name }: ContentBlock): string {
  const file = input?.["file_path"];
  const fileName = typeof file === "string" ? path.basename(file) : "a file";
  switch (name) {
    case "Read":
      return `Reading ${fileName}`;
    case "Edit":
    case "Write":
      return `Editing ${fileName}`;
    case "Bash":
      return String(input?.["description"] ?? "Running a command");
    case "Skill":
      return `Using the ${String(input?.["skill"])} skill`;
    default:
      return "Searching the code";
  }
}
