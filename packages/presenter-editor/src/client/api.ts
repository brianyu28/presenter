import { Api, EDITOR_PATH, SiteId, SiteInfo, TOKEN_HEADER } from "../shared/protocol";

async function request<T extends keyof Api>(
  method: T,
  body: Parameters<Api[T]>[0],
): Promise<ReturnType<Api[T]>> {
  const response = await fetch(`${EDITOR_PATH}api/${method}`, {
    method: "POST",
    headers: { [TOKEN_HEADER]: document.body.dataset["token"] ?? "" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error);
  }
  return result;
}

export const api = {
  edit: (changes: Parameters<Api["edit"]>[0]["changes"]) => request("edit", { changes }),
  undo: () => request("undo", {}),
  redo: () => request("redo", {}),

  async inspect(sites: SiteId[]): Promise<Map<SiteId, SiteInfo>> {
    const infos = await request("inspect", { sites });
    return new Map(infos.flatMap((info) => (info === null ? [] : [[info.id, info]])));
  },

  /** Opens a call in a code editor, using Vite's support for finding one that's running. */
  async openInEditor({ column, file, line }: SiteInfo): Promise<void> {
    await fetch(`/__open-in-editor?file=${encodeURIComponent(`${file}:${line}:${column}`)}`);
  },
};
