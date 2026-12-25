import path from "path";

import { AgentDetails } from "../../shared/protocol";
import { DEFAULT_CHOICE } from "../../shared/settings";
import { Agent, AgentOutput, AgentTask } from "./Agent";
import {
  Activity,
  describeCommand,
  describeEditing,
  describeFailure,
  describeReading,
  describeSearching,
  describeTool,
  FailureKind,
  THINKING,
} from "./agentMessages";
import { PICTURE_SERVER_NAME, PICTURE_TOOL_ID, PICTURE_TOOL_NAME } from "./pictureTool";
import { getAnywherePattern } from "./protectedFiles";

/** The parts of Claude Code's events that matter here. */
interface ClaudeEvent {
  readonly type: string;
  readonly subtype?: string;
  readonly session_id?: string;
  readonly message?: { readonly content?: ContentBlock[] };
  /** Why a reply failed, like "authentication_failed", which comes with a message that says so */
  readonly error?: string;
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
  readonly text?: string;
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
/** Variables that Claude Code would use instead of an API key */
const OVERRIDING_VARIABLES = [
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
];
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
  installUrl: "https://claude.com/claude-code",
  accountName: "Claude account",
  serviceName: "Claude",
  apiKey: { provider: "anthropic", variable: "ANTHROPIC_API_KEY" },
  configVariable: "CLAUDE_CONFIG_DIR",
  defaultConfigDirectory: ".claude",
  needsCommands: false,

  canSandboxCommands: (hasCommand) =>
    process.platform === "darwin" ||
    (process.platform === "linux" && hasCommand("bwrap") && hasCommand("socat")),

  getSkillDirectories: (configDirectory, root) => [
    path.join(configDirectory, "skills"),
    path.join(root, ".claude", "skills"),
  ],

  getDetails: (key) => ({
    arguments: [...COMMON_ARGUMENTS, "--no-session-persistence"],
    environment: getEnvironment(key),
    start: {
      send: [
        { type: "control_request", request_id: "details", request: { subtype: "initialize" } },
      ],
      end: true,
    },
    read(event) {
      const { response, type } = event as ConnectionEvent;
      if (type !== "control_response") {
        return {};
      }
      const { account, models = [] } = response?.response ?? {};
      const details: AgentDetails = {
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
      return { results: [details], end: true };
    },
  }),

  run: (task, key) => ({
    arguments: getArguments(task),
    environment: getEnvironment(key),
    start: { send: [createMessage(task)], end: true },
    read: (event) => ({ results: parseEvent(event) }),
  }),
};

/**
 * Uses the API key if there is one, and otherwise leaves out one from the shell, which it would use
 * instead of the account. Variables that it would use over the key are left out too.
 */
function getEnvironment(key: string | null): Record<string, string | undefined> {
  return key === null
    ? { ANTHROPIC_API_KEY: undefined }
    : {
        ...Object.fromEntries(OVERRIDING_VARIABLES.map((name) => [name, undefined])),
        ANTHROPIC_API_KEY: key,
      };
}

function getArguments({
  canRunCommands,
  conversation,
  directory,
  editableDirectories,
  effort,
  guidance,
  model,
  pictureServer,
  protectedFiles,
  readableDirectories,
}: AgentTask): string[] {
  return [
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
    // Packages that a workspace installs above the presentation are in the readable directories
    "--allowed-tools=Read(node_modules/**)",
    ...readableDirectories.flatMap((directory) => [
      `--allowed-tools=Read(${getRulePath(directory)})`,
      `--disallowed-tools=Edit(${getRulePath(directory)})`,
    ]),
    // In every directory that it can change, rather than only the one that it runs in
    ...[directory, ...editableDirectories].flatMap((root) =>
      protectedFiles.map(
        (pattern) => `--disallowed-tools=Edit(${getRuleRoot(root)}/${getAnywherePattern(pattern)})`,
      ),
    ),
    // The editor's own MCP server, which draws slides, is the only one that it has
    ...(pictureServer === null
      ? []
      : [
          `--mcp-config=${JSON.stringify({
            mcpServers: {
              [PICTURE_SERVER_NAME]: {
                type: "http",
                url: pictureServer.url,
                headers: { Authorization: `Bearer ${pictureServer.token}` },
              },
            },
          })}`,
          `--allowed-tools=${PICTURE_TOOL_ID}`,
        ]),
  ];
}

function createMessage({ attachments, image, prompt }: AgentTask): object {
  const content = [
    { type: "text", text: prompt },
    ...(image === null
      ? []
      : [{ type: "image", source: { type: "base64", media_type: "image/png", data: image } }]),
    ...attachments.map(({ data, mediaType }) => ({
      type: "image",
      source: { type: "base64", media_type: mediaType, data },
    })),
  ];
  return { type: "user", message: { role: "user", content } };
}

function parseEvent(event: unknown): AgentOutput[] {
  const {
    error,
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
    if (part?.type === "content_block_start" && part.content_block?.type === "thinking") {
      return [{ type: "activity", ...THINKING }];
    }
    return part?.delta?.type === "text_delta"
      ? [{ type: "text", text: part.delta.text ?? "" }]
      : [];
  }
  if (type === "assistant" && error !== undefined) {
    const text = (message?.content ?? []).map((block) => block.text ?? "").join(" ");
    return [{ type: "error", message: describeError(error, text.trim()) }];
  }
  if (type === "assistant") {
    return (message?.content ?? [])
      .filter((block) => block.type === "tool_use")
      .map((block): AgentOutput => ({ type: "activity", ...describeToolUse(block) }));
  }
  // What tools return comes back as if the user said it, and then Claude decides what to do next
  if (type === "user" && message?.content?.some((block) => block.type === "tool_result")) {
    return [{ type: "activity", ...THINKING }];
  }
  if (type === "result" && (is_error || subtype !== "success")) {
    const reason = result || errors?.join(" ") || "";
    return [{ type: "error", message: describeError(null, reason) }];
  }
  return [];
}

/**
 * Explains why Claude Code couldn't reply, from what kind of problem it says that it was and its
 * own short message, like "Not logged in · Please run /login", which is about its own commands.
 */
export function describeError(kind: string | null, text: string): string {
  return describeFailure(claudeCode, getFailureKind(kind, text), text);
}

function getFailureKind(kind: string | null, text: string): FailureKind | null {
  if (kind === "authentication_failed" || /not logged in|invalid api key/i.test(text)) {
    return /api key/i.test(text) ? "apiKey" : "signIn";
  }
  if (kind === "billing_error" || /credit balance/i.test(text)) {
    return "credits";
  }
  if (kind === "rate_limit" || /hit your .*limit/i.test(text)) {
    return /hit your .*limit|usage limit/i.test(text) ? "usageLimit" : "rateLimit";
  }
  if (/prompt is too long/i.test(text)) {
    return "tooLong";
  }
  if (kind === "max_output_tokens") {
    return "replyTooLong";
  }
  if (/connection error|fetch failed|ENOTFOUND|ECONNREFUSED/i.test(text)) {
    return "connection";
  }
  return kind === "server_error" ? "server" : null;
}

/** Returns everything in a directory as it's written in a rule, where `/` isn't the root. */
function getRulePath(directory: string): string {
  return `${getRuleRoot(directory)}/**`;
}

/** Writes an absolute path for a permission rule, which starts with two slashes. */
function getRuleRoot(directory: string): string {
  return `/${directory.split(path.sep).join("/")}`;
}

function describeToolUse({ input = {}, name }: ContentBlock): Activity {
  switch (name) {
    case "Read":
      return describeReading(input["file_path"]);
    case "Edit":
    case "Write":
      return describeEditing(input["file_path"]);
    case "Bash":
      return describeCommand(String(input["command"] ?? ""), input["description"]);
    case "Skill":
      return { text: `Using the ${String(input["skill"])} skill` };
    case PICTURE_TOOL_ID:
      return describeTool(PICTURE_TOOL_NAME, input);
    case "Grep":
    case "Glob":
      return describeSearching(input["pattern"]);
    default:
      return describeSearching(null);
  }
}
