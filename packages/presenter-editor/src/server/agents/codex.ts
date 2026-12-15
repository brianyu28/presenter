import path from "path";

import { AgentDetails, AgentModel } from "../../shared/protocol";
import { DEFAULT_CHOICE, toRecord } from "../../shared/settings";
import { Agent, AgentOutput, AgentTask, Exchange, Step } from "./Agent";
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
import { PICTURE_SERVER_NAME, PICTURE_TOOL_NAME } from "./pictureTool";
import { getProtectedDirectory, listDirectories } from "./protectedFiles";

/**
 * Keeps an API key in memory, so that it isn't saved over how someone signed in to Codex. The
 * option is only read when Codex starts, so it can't be set for a thread.
 */
const KEY_ARGUMENTS = ["-c", 'cli_auth_credentials_store="ephemeral"'];
/** Its own name for what the editor lets it do */
const PERMISSIONS = "presenter-editor";
/** Its tools that do anything outside of the presentation, which people's settings can turn on */
const OTHER_FEATURES = [
  "apps",
  "browser_use",
  "computer_use",
  "goals",
  "image_generation",
  "in_app_browser",
  "memories",
  "multi_agent",
  "multi_agent_v2",
  "plugins",
  "remote_plugin",
  "tool_suggest",
];

/**
 * OpenAI's coding agent, which people can sign in to with their ChatGPT account, or use with an
 * OpenAI API key without a plan. The editor talks to its app server, which says what it's doing as
 * it does it, and can list models and say who's signed in.
 */
export const codex: Agent = {
  id: "codex",
  name: "Codex",
  command: "codex",
  installUrl: "https://developers.openai.com/codex/cli",
  accountName: "ChatGPT account",
  serviceName: "Codex",
  apiKey: { provider: "openai", variable: "OPENAI_API_KEY" },
  configVariable: "CODEX_HOME",
  defaultConfigDirectory: ".codex",
  // It reads files with commands, so it can't do anything without them
  needsCommands: true,

  // It has its own sandbox for each of these
  canSandboxCommands: () => process.platform === "darwin" || process.platform === "linux",

  getSkillDirectories: (configDirectory, root) => [
    path.join(configDirectory, "skills"),
    path.join(root, ".agents", "skills"),
    path.join(root, ".codex", "skills"),
  ],

  getDetails(key) {
    // It still says who's signed in if it can't list models, which has it ask again next time
    const rpc = new Rpc<AgentDetails>(() => ({ end: true }));
    let account: string | null | undefined;
    let models: AgentModel[] | undefined;
    const finish = (): Step<AgentDetails> =>
      account === undefined || models === undefined
        ? {}
        : { results: [{ account, models }], end: true };
    const listModels = (cursor: string | null, listed: AgentModel[]): object =>
      rpc.request("model/list", { cursor }, (result) => {
        const page = toRecord(result);
        const all = [...listed, ...readModels(page["data"])];
        if (typeof page["nextCursor"] === "string") {
          return { send: [listModels(page["nextCursor"], all)] };
        }
        models = addDefaultModel(all);
        return finish();
      });
    const ask = (): Step<AgentDetails> => ({
      send: [
        rpc.request("account/read", {}, (result) => {
          account = describeAccount(toRecord(result)["account"]);
          return finish();
        }),
        listModels(null, []),
      ],
    });
    return {
      arguments: ["app-server", ...(key === null ? [] : KEY_ARGUMENTS)],
      environment: ENVIRONMENT,
      start: initialize(rpc, () => (key === null ? ask() : logIn(rpc, key, ask))),
      read: (message) => rpc.read(message, () => ({})),
    };
  },

  run(task, key) {
    const fail = (kind: FailureKind | null, text: string): Step<AgentOutput> => ({
      results: [{ type: "error", message: describeFailure(codex, kind, text) }],
      end: true,
    });
    const rpc = new Rpc<AgentOutput>((message) => fail(null, message));
    const startTurn = (result: unknown): Step<AgentOutput> => {
      const threadId = String(toRecord(toRecord(result)["thread"])["id"]);
      return {
        results: [{ type: "conversation", id: threadId }],
        send: [
          rpc.request(
            "turn/start",
            {
              threadId,
              input: createInput(task),
              // A thread keeps the model that it started with unless a turn says otherwise
              ...(task.model !== null && { model: task.model }),
              ...(task.effort !== null && { effort: task.effort }),
            },
            () => ({}),
          ),
        ],
      };
    };
    const startThread = (): Step<AgentOutput> => ({
      send: [
        // Its own settings say which tools and servers to turn off
        rpc.request("config/read", { cwd: task.directory }, (result) => {
          const params = createThreadParams(task, toRecord(toRecord(result)["config"]));
          return {
            send: [
              task.conversation === null
                ? rpc.request("thread/start", params, startTurn)
                : rpc.request(
                    "thread/resume",
                    { ...params, threadId: task.conversation },
                    startTurn,
                  ),
            ],
          };
        }),
      ],
    });
    const checkAccount = (): Step<AgentOutput> => ({
      send: [
        rpc.request("account/read", {}, (result) => {
          const { account, requiresOpenaiAuth } = toRecord(result);
          return account == null && requiresOpenaiAuth === true
            ? fail("signIn", "")
            : startThread();
        }),
      ],
    });
    return {
      arguments: ["app-server", ...(key === null ? [] : KEY_ARGUMENTS)],
      environment: ENVIRONMENT,
      start: initialize(rpc, () => (key === null ? checkAccount() : logIn(rpc, key, startThread))),
      read: (message) =>
        rpc.read(message, (method, params) => readNotification(method, params, key !== null)),
    };
  },
};

/** Leaves out keys from the shell, so that the commands that it runs can't see them. */
const ENVIRONMENT = { OPENAI_API_KEY: undefined, CODEX_API_KEY: undefined };

/** Says what Codex is doing, from what it says about a turn as it goes. */
function readNotification(
  method: string,
  params: Record<string, unknown>,
  usesKey: boolean,
): Step<AgentOutput> {
  const item = toRecord(params["item"]);
  switch (method) {
    case "item/started": {
      if (item["type"] === "agentMessage") {
        return { results: [{ type: "text", text: "\n\n" }] };
      }
      const activity = describeItem(item);
      return activity === null ? {} : { results: [{ type: "activity", ...activity }] };
    }
    case "item/completed":
      // It decides what to do next once a tool has finished
      return describeItem(item) === null ? {} : { results: [{ type: "activity", ...THINKING }] };
    // It tries again by itself, and says what went wrong at the end if it can't
    case "error":
      return params["willRetry"] === true
        ? { results: [{ type: "activity", text: "Reconnecting" }] }
        : {};
    case "item/agentMessage/delta":
      return { results: [{ type: "text", text: String(params["delta"] ?? "") }] };
    case "turn/completed": {
      const turn = toRecord(params["turn"]);
      if (turn["status"] !== "failed") {
        return { end: true };
      }
      const error = toRecord(turn["error"]);
      const text = String(error["message"] ?? "");
      return {
        results: [
          {
            type: "error",
            message: describeFailure(
              codex,
              getFailureKind(error["codexErrorInfo"], text, usesKey),
              text,
            ),
          },
        ],
        end: true,
      };
    }
    default:
      return {};
  }
}

/** Describes a tool that Codex has started to use, or returns null if it isn't one. */
function describeItem(item: Record<string, unknown>): Activity | null {
  switch (item["type"]) {
    case "reasoning":
      return THINKING;
    case "commandExecution": {
      const actions = (Array.isArray(item["commandActions"]) ? item["commandActions"] : []).map(
        toRecord,
      );
      const [first] = actions;
      if (actions.length === 1 && first?.["type"] === "read") {
        return describeReading(first["name"] || first["path"]);
      }
      if (
        first !== undefined &&
        actions.every(({ type }) => type === "search" || type === "listFiles")
      ) {
        return describeSearching(first["query"] ?? first["command"]);
      }
      // Its own commands are run in a shell, which isn't worth showing
      const command = actions.map((action) => String(action["command"])).join(" && ");
      return describeCommand(command || String(item["command"] ?? ""));
    }
    case "fileChange": {
      const [change] = Array.isArray(item["changes"]) ? item["changes"].map(toRecord) : [];
      return describeEditing(change?.["path"]);
    }
    case "mcpToolCall":
      return describeTool(String(item["tool"]), toRecord(item["arguments"]));
    case "imageView":
      return { text: "Looking at an image" };
    case "webSearch":
      return { text: "Searching the web" };
    default:
      return null;
  }
}

/** Tells what kind of problem an error from Codex is, from what it says and the response. */
function getFailureKind(info: unknown, text: string, usesKey: boolean): FailureKind | null {
  // Errors from responses are like { httpConnectionFailed: { httpStatusCode: 401 } }
  const [detail] = typeof info === "object" && info !== null ? Object.entries(info) : [];
  const status = toRecord(detail?.[1])["httpStatusCode"];
  if (info === "unauthorized" || status === 401) {
    return usesKey ? "apiKey" : "signIn";
  }
  if (
    (typeof info === "string" && /SpendLimitExceeded$/.test(info)) ||
    /insufficient_quota|billing|credit balance/i.test(text)
  ) {
    return "credits";
  }
  if (info === "usageLimitExceeded" || info === "sessionBudgetExceeded") {
    return "usageLimit";
  }
  if (info === "rateLimitExceeded" || status === 429) {
    return "rateLimit";
  }
  if (info === "contextWindowExceeded") {
    return "tooLong";
  }
  if (
    info === "serverOverloaded" ||
    info === "internalServerError" ||
    (typeof status === "number" && status >= 500)
  ) {
    return "server";
  }
  return detail !== undefined && status == null && /Failed|Disconnected/.test(detail[0])
    ? "connection"
    : null;
}

/**
 * Lets Codex change only the presentation and the directories that it was given, but not the
 * files that it's meant to leave alone, and keeps its commands off the network. Its own settings
 * can turn on other tools and servers, which are turned off, except for the editor's own.
 */
function createThreadParams(task: AgentTask, config: Record<string, unknown>): object {
  const roots = [task.directory, ...task.editableDirectories];
  return {
    cwd: task.directory,
    ...(task.model !== null && { model: task.model }),
    approvalPolicy: "never",
    developerInstructions: task.guidance,
    config: {
      default_permissions: PERMISSIONS,
      permissions: {
        [PERMISSIONS]: {
          extends: ":workspace",
          workspace_roots: Object.fromEntries(task.editableDirectories.map((root) => [root, true])),
          filesystem: getFileRules(roots, task.protectedFiles),
          network: { enabled: false },
        },
      },
      features: Object.fromEntries(OTHER_FEATURES.map((feature) => [feature, false])),
      web_search: "disabled",
      plugins: Object.fromEntries(
        Object.keys(toRecord(config["plugins"])).map((id) => [id, { enabled: false }]),
      ),
      mcp_servers: {
        ...Object.fromEntries(
          Object.keys(toRecord(config["mcp_servers"])).map((id) => [id, { enabled: false }]),
        ),
        ...(task.pictureServer !== null && {
          [PICTURE_SERVER_NAME]: {
            url: task.pictureServer.url,
            http_headers: { Authorization: `Bearer ${task.pictureServer.token}` },
            enabled_tools: [PICTURE_TOOL_NAME],
            // Nobody is asked, and it only draws slides
            default_tools_approval_mode: "approve",
          },
        }),
      },
    },
  };
}

/**
 * Protects files in each directory that Codex can change. Its patterns can only keep files from
 * being read as well as changed, and they'd reach into `node_modules`, which has to stay readable,
 * so they're given for each directory instead of everywhere.
 */
function getFileRules(roots: string[], patterns: string[]): Record<string, "read" | "deny"> {
  const directories = patterns.flatMap((pattern) => getProtectedDirectory(pattern) ?? []);
  const filePatterns = patterns.filter((pattern) => getProtectedDirectory(pattern) === null);
  return Object.fromEntries(
    roots.flatMap((root) => [
      ...directories.map((directory): [string, "read"] => [path.join(root, directory), "read"]),
      ...listDirectories(root, patterns).flatMap((directory) =>
        filePatterns
          // A pattern with a slash is only from the root
          .filter((pattern) => !pattern.includes("/") || directory === root)
          .map((pattern): [string, "deny"] => [path.join(directory, pattern), "deny"]),
      ),
    ]),
  );
}

function createInput({ attachments, image, prompt }: AgentTask): object[] {
  return [
    { type: "text", text: prompt, text_elements: [] },
    ...(image === null ? [] : [{ type: "image", url: `data:image/png;base64,${image}` }]),
    ...attachments.map(({ data, mediaType }) => ({
      type: "image",
      url: `data:${mediaType};base64,${data}`,
    })),
  ];
}

function readModels(data: unknown): AgentModel[] {
  return (Array.isArray(data) ? data : []).map(toRecord).map((model) => ({
    id: String(model["model"] ?? model["id"]),
    name: String(model["displayName"] ?? model["model"]),
    description: String(model["description"] ?? ""),
    efforts: readEfforts(model),
    isMinor: false,
    isDefault: model["isDefault"] === true,
  }));
}

/** Codex chooses a model from its own settings unless one is chosen here. */
function addDefaultModel(models: (AgentModel & { isDefault?: boolean })[]): AgentModel[] {
  const defaultModel = models.find(({ isDefault }) => isDefault);
  const unique = models.filter(
    (model, index) => models.findIndex(({ id }) => id === model.id) === index,
  );
  return [
    {
      id: DEFAULT_CHOICE,
      name: "Default",
      description: "The model that Codex is set to use",
      efforts: defaultModel?.efforts ?? [],
      isMinor: false,
    },
    ...unique.map(({ isDefault: _, ...model }) => model),
  ];
}

function readEfforts(model: Record<string, unknown>): string[] {
  const efforts = model["supportedReasoningEfforts"];
  return (Array.isArray(efforts) ? efforts : []).map((effort) =>
    String(toRecord(effort)["reasoningEffort"] ?? effort),
  );
}

function describeAccount(value: unknown): string | null {
  const account = toRecord(value);
  switch (account["type"]) {
    case undefined:
      return null;
    case "chatgpt":
      return typeof account["email"] === "string" ? account["email"] : "Signed in";
    case "apiKey":
      return "an API key";
    default:
      return "Signed in";
  }
}

/** Says who the editor is, which Codex needs before anything else. */
function initialize<T>(rpc: Rpc<T>, next: () => Step<T>): Step<T> {
  return {
    send: [
      rpc.request(
        "initialize",
        { clientInfo: { name: "presenter-editor", title: "Presenter editor", version: "1" } },
        () => {
          const step = next();
          return { ...step, send: [{ method: "initialized" }, ...(step.send ?? [])] };
        },
      ),
    ],
  };
}

/** Signs in with an API key, which Codex only keeps until it stops. */
function logIn<T>(rpc: Rpc<T>, key: string, next: () => Step<T>): Step<T> {
  return { send: [rpc.request("account/login/start", { type: "apiKey", apiKey: key }, next)] };
}

type Handler<T> = (result: unknown) => Step<T>;

/**
 * Keeps track of requests to Codex's app server, which answers each one with its ID, in JSON-RPC
 * without the version. It sends its own requests too, like to approve a command, which are
 * declined, since nobody is asked.
 */
class Rpc<T> {
  private nextId = 0;
  private readonly handlers = new Map<number, Handler<T>>();

  /** Takes what to do if a request fails, from what Codex said. */
  constructor(private readonly onError: (message: string) => Step<T>) {}

  /** Returns a request to send, and remembers what to do with the answer. */
  request(method: string, params: object, onResult: Handler<T>): object {
    const id = this.nextId++;
    this.handlers.set(id, onResult);
    return { id, method, params };
  }

  read(
    message: unknown,
    onNotification: (method: string, params: Record<string, unknown>) => Step<T>,
  ): Step<T> {
    const { error, id, method, params, result } = toRecord(message);
    if (typeof method === "string" && id !== undefined) {
      return {
        send: [{ id, error: { code: -32601, message: "The editor doesn’t answer requests." } }],
      };
    }
    if (typeof method === "string") {
      return onNotification(method, toRecord(params));
    }
    const handler = typeof id === "number" ? this.handlers.get(id) : undefined;
    if (handler === undefined) {
      return {};
    }
    this.handlers.delete(id as number);
    return error === undefined
      ? handler(result)
      : this.onError(String(toRecord(error)["message"] ?? "Codex couldn’t answer."));
  }
}
