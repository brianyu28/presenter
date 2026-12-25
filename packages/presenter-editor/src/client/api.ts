import {
  AGENT_PATH,
  AgentEvent,
  AgentRequest,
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

function post(path: string, body: unknown): Promise<Response> {
  return fetch(`${EDITOR_PATH}${path}`, {
    method: "POST",
    headers: { [TOKEN_HEADER]: document.body.dataset["token"] ?? "" },
    body: JSON.stringify(body),
  });
}

async function request<T extends keyof Api>(
  method: T,
  body: Parameters<Api[T]>[0],
): Promise<Awaited<ReturnType<Api[T]>>> {
  const response = await post(`api/${method}`, body);
  const result = await response.json();
  if (!response.ok) {
    throw result.isStale ? new StaleCodeError(result.error) : new Error(result.error);
  }
  return result;
}

/** A request was about an older version of the code, so it can work after the next reload. */
export class StaleCodeError extends Error {}

export const api = {
  edit: (changes: Change[]) => request("edit", { changes, isAmending: false }),
  /** Makes an edit that's undone along with the one before it. */
  amendEdit: (changes: Change[]) => request("edit", { changes, isAmending: true }),
  replaceEdit: (changes: Change[]) => request("replaceEdit", { changes }),
  undo: () => request("undo", {}),
  redo: () => request("redo", {}),
  getHistory: () => request("getHistory", {}),
  trace: (requests: TraceRequest[]) => request("trace", { requests }),
  getUsers: (module: ModuleKey, name: string) => request("getUsers", { module, name }),

  getComponents: () => request("getComponents", {}),
  getComponentCalls: (sites: SiteId[]) => request("getComponentCalls", { sites }),
  findSlideCall: (body: Body<"findSlideCall">) => request("findSlideCall", body),
  setOption: (body: Body<"setOption">) => request("setOption", body),
  addSceneWithModel: (body: Body<"addSceneWithModel">) => request("addSceneWithModel", body),
  addModelToScene: (body: Body<"addModelToScene">) => request("addModelToScene", body),
  setSoundtrack: (body: Body<"setSoundtrack">) => request("setSoundtrack", body),
  addModelNode: (body: Body<"addModelNode">) => request("addModelNode", body),
  addObject: (body: Body<"addObject">) => request("addObject", body),
  addImage: (body: Body<"addImage">) => request("addImage", body),
  duplicateObjects: (body: Body<"duplicateObjects">) => request("duplicateObjects", body),
  copyObjects: (items: ListItem[]) => request("copyObjects", { items }),
  pasteObjects: (body: Body<"pasteObjects">) => request("pasteObjects", body),
  addSlide: (body: Body<"addSlide">) => request("addSlide", body),
  duplicateSlide: (item: ListItem) => request("duplicateSlide", { item }),
  removeItems: (items: ListItem[], areSlides = false) =>
    request("removeItems", { items, areSlides }),
  moveItem: (item: ListItem, index: number) => request("moveItem", { item, index }),
  moveItems: (items: ListItem[], index: number) => request("moveItems", { items, index }),
  groupItems: (body: Body<"groupItems">) => request("groupItems", body),
  ungroupItem: (item: ListItem) => request("ungroupItem", { item }),
  getGroupOptions: (item: ListItem) => request("getGroupOptions", { item }),
  getItemName: (item: ListItem) => request("getItemName", { item }),
  renameItem: (item: ListItem, name: string) => request("renameItem", { item, name }),

  getAnimationMethods: (body: Body<"getAnimationMethods">) => request("getAnimationMethods", body),
  addAnimation: (body: Body<"addAnimation">) => request("addAnimation", body),
  moveAnimation: (body: Body<"moveAnimation">) => request("moveAnimation", body),
  removeAnimations: (body: Body<"removeAnimations">) => request("removeAnimations", body),
  setAnimationOption: (body: Body<"setAnimationOption">) => request("setAnimationOption", body),
  setContentInterpolator: (body: Body<"setContentInterpolator">) =>
    request("setContentInterpolator", body),

  getSettings: () => request("getSettings", {}),
  getVersions: () => request("getVersions", {}),
  changeSettings: (body: Body<"changeSettings">) => request("changeSettings", body),

  getAgents: () => request("getAgents", {}),
  setApiKey: (body: Body<"setApiKey">) => request("setApiKey", body),
  removeApiKey: (body: Body<"removeApiKey">) => request("removeApiKey", body),
  stopAgent: () => request("stopAgent", {}),
  getImages: () => request("getImages", {}),
  getModels: () => request("getModels", {}),
  getTheme: () => request("getTheme", {}),
  setThemeValue: (body: Body<"setThemeValue">) => request("setThemeValue", body),
  exportDeck: (body: Body<"exportDeck">) => request("exportDeck", body),
  installPackages: (body: Body<"installPackages">) => request("installPackages", body),
  getMissingPackages: (body: Body<"getMissingPackages">) => request("getMissingPackages", body),
  revealFile: (body: Body<"revealFile">) => request("revealFile", body),
  readCode: (body: Body<"readCode">) => request("readCode", body),
  saveCode: (body: Body<"saveCode">) => request("saveCode", body),
  revertChanges: (body: Body<"revertChanges">) => request("revertChanges", body),
  bringBackChanges: (body: Body<"bringBackChanges">) => request("bringBackChanges", body),
  getConversations: () => request("getConversations", {}),
  saveConversation: (body: Body<"saveConversation">) => request("saveConversation", body),
  submitPicture: (body: Body<"submitPicture">) => request("submitPicture", body),
  deleteConversation: (body: Body<"deleteConversation">) => request("deleteConversation", body),
  /** Runs an agent until it finishes, and reports what it does along the way. */
  async runAgent(body: AgentRequest, onEvent: (event: AgentEvent) => void): Promise<void> {
    const response = await post(AGENT_PATH, body);
    if (!response.ok || response.body === null) {
      throw new Error((await response.json()).error);
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = "";
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      const lines = (text + part.value).split("\n");
      text = lines.pop()!;
      lines.forEach((line) => onEvent(JSON.parse(line)));
    }
  },

  async inspect(sites: SiteId[]): Promise<Map<SiteId, SiteInfo>> {
    const infos = await request("inspect", { sites });
    return new Map(infos.flatMap((info) => (info === null ? [] : [[info.id, info]])));
  },

  /**
   * Opens some code in a code editor, using Vite's support for finding one that's running. The file
   * can be relative to the presentation's directory.
   */
  async openInEditor({
    column,
    file,
    line,
  }: Pick<SiteInfo, "column" | "file" | "line">): Promise<void> {
    const root = decodeURI(document.body.dataset["root"] ?? "");
    const path = /^(\/|[a-z]:)/i.test(file) ? file : `${root}/${file}`;
    await fetch(`/__open-in-editor?file=${encodeURIComponent(`${path}:${line}:${column}`)}`);
  },
};
