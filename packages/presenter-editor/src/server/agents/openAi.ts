import { randomUUID } from "crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { homedir } from "os";
import path from "path";

import { AgentDetails, AgentModel } from "../../shared/protocol";
import { DEFAULT_CHOICE, toRecord } from "../../shared/settings";
import { AgentOutput, AgentTask, BuiltInAgent } from "./Agent";
import { describeFileTool, FILE_TOOLS, FileTools, ToolDefinition } from "./fileTools";
import {
  describePicture,
  PICTURE_TOOL_DESCRIPTION,
  PICTURE_TOOL_NAME,
  PICTURE_TOOL_PARAMETERS,
  readPictureRequest,
} from "./pictureTool";

/** Can be changed to use another server that works the same way, like a proxy. */
const BASE_URL_VARIABLE = "OPENAI_BASE_URL";
const DEFAULT_BASE_URL = "https://api.openai.com/v1";
/** Used if the models can't be listed, which every account has */
const FALLBACK_MODEL = "gpt-5";
/** The levels that every reasoning model has, though some have more */
const EFFORTS = ["low", "medium", "high"];
/** How many responses it can ask for in a turn, which stops it if it goes around in circles */
const MAX_STEPS = 60;
const DETAILS_TIMEOUT = 10_000;
/** Models that aren't for writing text and code, or that are a fixed version of another */
const OTHER_MODELS =
  /audio|realtime|transcribe|tts|search|image|instruct|embedding|moderation|computer|research|-\d{4}(-\d{2}-\d{2})?$/;
/** Replaces pictures from earlier messages, which are out of date and would be sent every time */
const PICTURE_TOOL: ToolDefinition = {
  name: PICTURE_TOOL_NAME,
  description: PICTURE_TOOL_DESCRIPTION,
  parameters: PICTURE_TOOL_PARAMETERS,
};
const OLD_IMAGE_TEXT = "(A picture from earlier, which is left out to keep requests small.)";

/** An item in what OpenAI's Responses API is given and returns, which is saved as it is. */
type Item = Record<string, unknown>;

/** Output that isn't an error, which is returned instead. */
type Output = Exclude<AgentOutput, { type: "error" }>;

/** A list of models, which is kept for as long as the same key is used. */
let modelList: { key: string; models: Promise<string[]> } | null = null;

/**
 * Uses OpenAI's models through its API, with an agent loop that the editor runs itself. Since the
 * API doesn't keep anything, each conversation is saved in the editor's own state directory.
 */
export const openAi: BuiltInAgent = {
  kind: "builtIn",
  id: "openai",
  name: "OpenAI",
  apiKey: { provider: "openai", variable: "OPENAI_API_KEY" },

  forget(conversation) {
    rmSync(getHistoryFile(conversation), { force: true });
  },

  async getDetails(key): Promise<AgentDetails> {
    const ids = await listModels(key).catch((error: unknown) => {
      throw new Error(describeFailure(error));
    });
    const latest = findLatestVersion(ids);
    const defaultModel = findDefaultModel(ids);
    const models = ids
      .map((id): AgentModel => ({
        id,
        name: getModelName(id),
        description: "",
        efforts: getEfforts(id),
        isMinor: !["", "-mini", "-nano"].some((size) => id === `gpt-${latest}${size}`),
      }))
      .sort((a, b) => Number(a.isMinor) - Number(b.isMinor) || compareModels(a.id, b.id));
    return {
      account: null,
      models: [
        {
          id: DEFAULT_CHOICE,
          name: "Default",
          description: getModelName(defaultModel),
          efforts: getEfforts(defaultModel),
          isMinor: false,
        },
        ...models,
      ],
    };
  },

  async run(task, key, signal, onOutput) {
    const id = task.conversation ?? randomUUID();
    const history = task.conversation === null ? [] : readHistory(task.conversation);
    if (history === null) {
      return "This conversation can’t be continued, since what was said in it wasn’t saved.";
    }
    onOutput({ type: "conversation", id });
    history.splice(0, history.length, ...history.map(removeImages), createMessage(task));

    const model =
      task.model ?? (await listModels(key).then(findDefaultModel, () => FALLBACK_MODEL));
    const instructions = createInstructions(task);
    const tools = new FileTools(task);
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const output = await requestResponse(key, signal, onOutput, {
          model,
          instructions,
          input: history,
          tools: [...FILE_TOOLS, PICTURE_TOOL].map((tool) => ({
            type: "function",
            strict: true,
            ...tool,
          })),
          store: false,
          stream: true,
          ...(getEfforts(model).length > 0 && {
            ...(task.effort !== null && { reasoning: { effort: task.effort } }),
            // Lets it keep its reasoning between requests, without OpenAI keeping anything
            include: ["reasoning.encrypted_content"],
          }),
        });
        const calls = output.filter(({ type }) => type === "function_call");
        const results: Item[] = [];
        // Pictures can't be what a tool returns, so they're sent after, as if from the person
        const pictures: Item[] = [];
        for (const call of calls) {
          const input = parseArguments(call["arguments"]);
          const name = String(call["name"]);
          let result: string;
          if (name === PICTURE_TOOL_NAME) {
            const picture = await drawPicture(task, input, onOutput);
            result = typeof picture === "string" ? picture : "The picture is in the next message.";
            if (typeof picture !== "string") {
              pictures.push(picture);
            }
          } else {
            onOutput({ type: "activity", text: describeFileTool(name, input) });
            result = tools.run(name, input);
          }
          results.push({ type: "function_call_output", call_id: call["call_id"], output: result });
        }
        // Only saved along with what each call returned, since one can't be sent without the other
        history.push(...output, ...results, ...pictures);
        writeHistory(id, history);
        if (calls.length === 0) {
          return null;
        }
        onOutput({ type: "activity", text: "Thinking" });
        if (signal.aborted) {
          return "Stopped.";
        }
      }
      return `${openAi.name} stopped after ${MAX_STEPS} steps, before it finished.`;
    } catch (error) {
      writeHistory(id, history);
      return signal.aborted ? "Stopped." : describeFailure(error);
    }
  },
};

/** Asks for a response, and streams what it says. Returns everything that it's made of. */
async function requestResponse(
  key: string,
  signal: AbortSignal,
  onOutput: (output: Output) => void,
  body: Record<string, unknown>,
): Promise<Item[]> {
  const response = await fetch(`${getBaseUrl()}/responses`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || response.body === null) {
    throw new Error(await getErrorMessage(response));
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    const events = (text + part.value).split(/\r?\n\r?\n/);
    text = events.pop()!;
    for (const event of events) {
      const data = event
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice("data:".length).trimStart())
        .join("\n");
      const output =
        data === "" || data === "[DONE]" ? null : handleEvent(JSON.parse(data), onOutput);
      if (output !== null) {
        void reader.cancel();
        return output;
      }
    }
  }
  throw new Error(`${openAi.name} stopped responding before it finished.`);
}

/** Reports what a streamed event says, and returns the output once it's complete. */
function handleEvent(event: Item, onOutput: (output: Output) => void): Item[] | null {
  const item = toRecord(event["item"]);
  const response = toRecord(event["response"]);
  switch (event["type"]) {
    case "response.output_item.added":
      if (item["type"] === "function_call") {
        onOutput({ type: "activity", text: describeFileTool(String(item["name"]), {}) });
      }
      return null;
    case "response.content_part.added":
      // Starts each part of what it says on its own paragraph, like Claude Code does
      return toRecord(event["part"])["type"] === "output_text"
        ? (onOutput({ type: "text", text: "\n\n" }), null)
        : null;
    case "response.output_text.delta":
      onOutput({ type: "text", text: String(event["delta"] ?? "") });
      return null;
    case "response.completed":
      return Array.isArray(response["output"]) ? response["output"].map(toRecord) : [];
    case "response.incomplete": {
      const reason = toRecord(response["incomplete_details"])["reason"];
      throw new Error(
        `${openAi.name} stopped before it finished${reason ? ` (${String(reason)})` : ""}.`,
      );
    }
    case "response.failed":
      throw new Error(String(toRecord(response["error"])["message"] ?? `${openAi.name} failed.`));
    case "error":
      throw new Error(String(event["message"] ?? `${openAi.name} failed.`));
    default:
      return null;
  }
}

/** Lists the models that the key can use, once for each key, unless that fails. */
function listModels(key: string): Promise<string[]> {
  if (modelList?.key !== key) {
    const models = fetch(`${getBaseUrl()}/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(DETAILS_TIMEOUT),
    }).then(async (response) => {
      if (!response.ok) {
        throw new Error(await getErrorMessage(response));
      }
      const data = toRecord(await response.json())["data"];
      return (Array.isArray(data) ? data : [])
        .map((model) => String(toRecord(model)["id"]))
        .filter((id) => /^(gpt-\d|o\d)/.test(id) && !OTHER_MODELS.test(id));
    });
    modelList = { key, models };
    models.catch(() => {
      // It might work next time, such as once there's an internet connection
      if (modelList?.models === models) {
        modelList = null;
      }
    });
  }
  return modelList.models;
}

async function getErrorMessage(response: Response): Promise<string> {
  if (response.status === 401) {
    return `${openAi.name} didn’t accept the API key. Check it in the settings.`;
  }
  const text = await response.text().catch(() => "");
  let message = "";
  let code = "";
  try {
    const error = toRecord(toRecord(JSON.parse(text))["error"]);
    message = typeof error["message"] === "string" ? error["message"] : "";
    code = typeof error["code"] === "string" ? error["code"] : "";
  } catch {
    // Not every error is JSON
  }
  if (code === "insufficient_quota") {
    return `This ${openAi.name} account is out of credits. Check its plan and billing on the OpenAI website.`;
  }
  if (response.status === 429) {
    return `${openAi.name} is getting too many requests from this account. Try again in a moment.`;
  }
  if (response.status >= 500) {
    return `${openAi.name} is having problems right now. Try again in a moment.`;
  }
  if (message !== "") {
    return message;
  }
  return `${openAi.name} responded with ${response.status}${text ? `: ${text.slice(0, 200)}` : "."}`;
}

/** Explains an error, including requests that never reached the API. */
function describeFailure(error: unknown): string {
  // fetch only says "fetch failed", and has the reason as its cause
  if (error instanceof TypeError && error.message === "fetch failed") {
    return `${openAi.name} couldn’t be reached. Check your internet connection, then try again.`;
  }
  return error instanceof Error ? error.message : String(error);
}

function getBaseUrl(): string {
  return (process.env[BASE_URL_VARIABLE] || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

/** Returns the newest version of GPT that there's a model for, like "5.2". */
function findLatestVersion(ids: string[]): string | null {
  const versions = ids.flatMap((id) => /^gpt-(\d+(?:\.\d+)?)(-mini|-nano)?$/.exec(id)?.[1] ?? []);
  return versions.sort((a, b) => Number(b) - Number(a))[0] ?? null;
}

/** Uses the newest full-size model, rather than one that's faster or that costs much more. */
function findDefaultModel(ids: string[]): string {
  const latest = findLatestVersion(ids);
  return latest !== null && ids.includes(`gpt-${latest}`)
    ? `gpt-${latest}`
    : (ids[0] ?? FALLBACK_MODEL);
}

/** Puts newer models first, and full-size ones before smaller ones. */
function compareModels(a: string, b: string): number {
  const getVersion = (id: string) => Number(/^(?:gpt-|o)(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0);
  return getVersion(b) - getVersion(a) || a.length - b.length || a.localeCompare(b);
}

function getModelName(id: string): string {
  return id.replace(/^gpt-/, "GPT-");
}

/** Reasoning models can be told how much to reason, which are the o-series and GPT-5 onwards. */
function getEfforts(id: string): string[] {
  const version = Number(/^gpt-(\d+)/.exec(id)?.[1] ?? 0);
  return (/^o\d/.test(id) || version >= 5) && !id.includes("chat") ? EFFORTS : [];
}

/** Gives the guide to Presenter.js along with the instructions, since it can't load skills. */
/** Gets a picture of a slide from the editor, as a message, or what went wrong. */
async function drawPicture(
  task: AgentTask,
  input: Record<string, unknown>,
  onOutput: (output: Output) => void,
): Promise<Item | string> {
  const request = readPictureRequest(input);
  if (typeof request === "string") {
    return request;
  }
  onOutput({ type: "activity", text: `Looking at slide ${request.slide}` });
  const result = await task.drawSlide(request.slide, request.build);
  if ("error" in result) {
    return result.error;
  }
  return {
    role: "user",
    content: [
      { type: "input_text", text: describePicture(request.slide, request.build) },
      { type: "input_image", image_url: `data:image/png;base64,${result.image}`, detail: "auto" },
    ],
  };
}

function createInstructions({ guidance, skillDirectory }: AgentTask): string {
  const skillFile = skillDirectory && path.join(skillDirectory, "SKILL.md");
  if (skillFile === null || !existsSync(skillFile)) {
    return guidance;
  }
  const skill = readFileSync(skillFile, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "");
  return `${guidance}\n\n<presenter-skill directory="${skillDirectory}">\n${skill.trim()}\n</presenter-skill>`;
}

function createMessage({ attachments, image, prompt }: AgentTask): Item {
  return {
    role: "user",
    content: [
      { type: "input_text", text: prompt },
      ...(image === null
        ? []
        : [{ type: "input_image", image_url: `data:image/png;base64,${image}`, detail: "auto" }]),
      ...attachments.map(({ data, mediaType }) => ({
        type: "input_image",
        image_url: `data:${mediaType};base64,${data}`,
        detail: "auto",
      })),
    ],
  };
}

function removeImages(item: Item): Item {
  if (item["role"] !== "user" || !Array.isArray(item["content"])) {
    return item;
  }
  const content = item["content"].map(toRecord);
  return {
    ...item,
    content: content.map((part) =>
      part["type"] === "input_image" ? { type: "input_text", text: OLD_IMAGE_TEXT } : part,
    ),
  };
}

function parseArguments(text: unknown): Record<string, unknown> {
  try {
    return toRecord(JSON.parse(String(text)));
  } catch {
    return {};
  }
}

/** Keeps conversations in the user's own folder, since they're private. */
function getHistoryFile(id: string): string {
  if (!/^[\w-]+$/.test(id)) {
    throw new Error("That isn't a conversation.");
  }
  const stateDirectory = process.env["XDG_STATE_HOME"] || path.join(homedir(), ".local", "state");
  return path.join(stateDirectory, "presenter-editor", "agents", openAi.id, `${id}.json`);
}

function readHistory(id: string): Item[] | null {
  try {
    const items = JSON.parse(readFileSync(getHistoryFile(id), "utf8")) as unknown;
    return Array.isArray(items) ? items.map(toRecord) : null;
  } catch {
    return null;
  }
}

function writeHistory(id: string, history: Item[]): void {
  const file = getHistoryFile(id);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(history));
}
