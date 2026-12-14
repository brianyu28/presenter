import {
  Api,
  Change,
  EDITOR_PATH,
  ListItem,
  ModuleKey,
  SiteId,
  SiteInfo,
  TOKEN_HEADER,
  TraceRequest,
} from "../shared/protocol";

type Body<T extends keyof Api> = Parameters<Api[T]>[0];

async function request<T extends keyof Api>(
  method: T,
  body: Parameters<Api[T]>[0],
): Promise<Awaited<ReturnType<Api[T]>>> {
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
  edit: (changes: Change[]) => request("edit", { changes, isAmending: false }),
  /** Makes an edit that's undone along with the one before it. */
  amendEdit: (changes: Change[]) => request("edit", { changes, isAmending: true }),
  replaceEdit: (changes: Change[]) => request("replaceEdit", { changes }),
  undo: () => request("undo", {}),
  redo: () => request("redo", {}),
  trace: (requests: TraceRequest[]) => request("trace", { requests }),
  getUsers: (module: ModuleKey, name: string) => request("getUsers", { module, name }),

  getComponents: () => request("getComponents", {}),
  getComponentCalls: (sites: SiteId[]) => request("getComponentCalls", { sites }),
  setOption: (body: Body<"setOption">) => request("setOption", body),
  addObject: (body: Body<"addObject">) => request("addObject", body),
  addImage: (body: Body<"addImage">) => request("addImage", body),
  duplicateObject: (item: ListItem) => request("duplicateObject", { item }),
  addSlide: (body: Body<"addSlide">) => request("addSlide", body),
  duplicateSlide: (item: ListItem) => request("duplicateSlide", { item }),
  removeItem: (item: ListItem) => request("removeItem", { item }),
  moveItem: (item: ListItem, index: number) => request("moveItem", { item, index }),

  getAnimationMethods: (body: Body<"getAnimationMethods">) => request("getAnimationMethods", body),
  addAnimation: (body: Body<"addAnimation">) => request("addAnimation", body),
  moveAnimation: (body: Body<"moveAnimation">) => request("moveAnimation", body),
  removeAnimation: (body: Body<"removeAnimation">) => request("removeAnimation", body),
  setAnimationOption: (body: Body<"setAnimationOption">) => request("setAnimationOption", body),

  async inspect(sites: SiteId[]): Promise<Map<SiteId, SiteInfo>> {
    const infos = await request("inspect", { sites });
    return new Map(infos.flatMap((info) => (info === null ? [] : [[info.id, info]])));
  },

  /** Opens a call in a code editor, using Vite's support for finding one that's running. */
  async openInEditor({ column, file, line }: SiteInfo): Promise<void> {
    await fetch(`/__open-in-editor?file=${encodeURIComponent(`${file}:${line}:${column}`)}`);
  },
};
