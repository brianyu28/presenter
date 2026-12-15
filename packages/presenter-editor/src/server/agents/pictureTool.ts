import { PictureResult } from "./SlidePictures";

/** What the tool is called, which Claude Code knows it as with the server's name before it */
export const PICTURE_TOOL_NAME = "render_slide";
export const PICTURE_SERVER_NAME = "presenter-editor";
/** Claude Code's name for the tool, which it has to be allowed to use by */
export const PICTURE_TOOL_ID = `mcp__${PICTURE_SERVER_NAME}__${PICTURE_TOOL_NAME}`;

export const PICTURE_TOOL_DESCRIPTION =
  "Shows a slide as the editor draws it, exactly like the person sees it, once the editor has " +
  "loaded the files that you've saved. If the presentation doesn't load, it says why instead.";

/** The tool's options, as a JSON schema */
export const PICTURE_TOOL_PARAMETERS = {
  type: "object",
  properties: {
    slide: { type: "integer", description: "Which slide, from 1" },
    build: {
      type: ["integer", "null"],
      description:
        "Which build to show it at, where 0 is before any of them, or null for how it ends up",
    },
  },
  required: ["slide", "build"],
  additionalProperties: false,
};

/** Reads what an agent asked to see, or says what's wrong with how it asked. */
export function readPictureRequest(
  input: Record<string, unknown>,
): { slide: number; build: number | null } | string {
  const { build = null, slide } = input;
  if (typeof slide !== "number" || !Number.isInteger(slide)) {
    return "Say which slide to show, as a number from 1.";
  }
  if (build !== null && (typeof build !== "number" || !Number.isInteger(build))) {
    return "The build has to be a whole number, or null for the end of the slide.";
  }
  return { slide, build };
}

/** Describes a picture for the agent, to go along with it. */
export function describePicture(slide: number, build: number | null): string {
  return build === null
    ? `Slide ${slide}, at the end of its builds.`
    : `Slide ${slide}, at build ${build}.`;
}

interface JsonRpcRequest {
  readonly jsonrpc: "2.0";
  readonly id?: string | number | null;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

/**
 * Answers a message from Claude Code to the editor's MCP server, which only has the tool to draw
 * slides. It's sent over HTTP, and each answer is JSON rather than a stream. Returns null for
 * notifications, which aren't answered.
 */
export async function answerMcpMessage(
  message: JsonRpcRequest,
  draw: (slide: number, build: number | null) => Promise<PictureResult>,
): Promise<object | null> {
  const { id = null, method, params = {} } = message;
  if (id === null || method.startsWith("notifications/")) {
    return null;
  }
  const answer = (result: object) => ({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize":
      return answer({
        protocolVersion:
          typeof params["protocolVersion"] === "string" ? params["protocolVersion"] : "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: PICTURE_SERVER_NAME, version: "1.0.0" },
      });
    case "ping":
      return answer({});
    case "tools/list":
      return answer({
        tools: [
          {
            name: PICTURE_TOOL_NAME,
            description: PICTURE_TOOL_DESCRIPTION,
            inputSchema: PICTURE_TOOL_PARAMETERS,
          },
        ],
      });
    case "tools/call": {
      const input = (params["arguments"] ?? {}) as Record<string, unknown>;
      const request =
        params["name"] === PICTURE_TOOL_NAME ? readPictureRequest(input) : "There's no such tool.";
      if (typeof request === "string") {
        return answer({ content: [{ type: "text", text: request }], isError: true });
      }
      const result = await draw(request.slide, request.build);
      return answer(
        "error" in result
          ? { content: [{ type: "text", text: result.error }], isError: true }
          : {
              content: [
                { type: "image", data: result.image, mimeType: "image/png" },
                { type: "text", text: describePicture(request.slide, request.build) },
              ],
            },
      );
    }
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown method: ${method}` } };
  }
}
