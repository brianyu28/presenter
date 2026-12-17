import {
  EDITOR_PATH,
  MAX_UPLOAD_SIZE,
  PublicFile,
  TOKEN_HEADER,
  UPLOAD_PATH,
} from "../../shared/protocol";
import type { Editor } from "../editor";
import type { Messages } from "../interface/Messages";

/** Files larger than this show how much of them has been sent or loaded, in bytes */
const PROGRESS_SIZE = 5_000_000;

/** Returns where the presentation serves a file in its public folder from, which is under Vite's base. */
export function getPublicFileUrl({ name }: Pick<PublicFile, "name">): string {
  const base = new URL(document.body.dataset["presentation"] ?? "/", location.href);
  const directory = base.pathname.endsWith("/")
    ? base.pathname
    : base.pathname.replace(/[^/]*$/, "");
  return directory + name.split("/").map(encodeURIComponent).join("/");
}

/**
 * Sends a file's contents to the editor's server, for an edit that adds it to the public folder,
 * and returns what the edit refers to it by. Returns null if it couldn't be sent, after saying why.
 */
export async function uploadFile({ messages }: Editor, file: File): Promise<string | null> {
  if (file.size > MAX_UPLOAD_SIZE) {
    messages.showMessage(
      `${file.name} is too large to add here, over ${MAX_UPLOAD_SIZE / 1_000_000_000} GB. Copy it into the public folder instead.`,
      true,
    );
    return null;
  }
  const showProgress = createProgress(messages, `Copying ${file.name}`, file.size);
  try {
    return await new Promise<string>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("POST", `${EDITOR_PATH}${UPLOAD_PATH}`);
      request.setRequestHeader(TOKEN_HEADER, document.body.dataset["token"] ?? "");
      request.responseType = "json";
      request.upload.onprogress = ({ loaded }) => showProgress(loaded);
      request.onload = () => {
        showProgress(null);
        const body = request.response as { upload?: string; error?: string } | null;
        if (request.status === 200 && body?.upload !== undefined) {
          resolve(body.upload);
        } else {
          reject(new Error(body?.error ?? `${file.name} couldn’t be added.`));
        }
      };
      request.onerror = () => {
        showProgress(null);
        reject(new Error(`${file.name} couldn’t be sent to the editor.`));
      };
      request.send(file);
    });
  } catch (error) {
    messages.showError(error);
    return null;
  }
}

/** Loads a file from the public folder. Returns null if it couldn't be, after saying so. */
export async function loadPublicFile(
  { messages }: Editor,
  file: PublicFile,
): Promise<ArrayBuffer | null> {
  const showProgress = createProgress(messages, `Loading ${file.name}`, file.size);
  try {
    const response = await fetch(getPublicFileUrl(file));
    if (!response.ok || response.body === null) {
      throw new Error(response.statusText);
    }
    const chunks: BlobPart[] = [];
    let loaded = 0;
    const reader = response.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      chunks.push(part.value);
      loaded += part.value.length;
      showProgress(loaded);
    }
    showProgress(null);
    return await new Blob(chunks).arrayBuffer();
  } catch (error) {
    console.warn(error);
    showProgress(null);
    messages.showNote(`${file.name} couldn’t be loaded.`);
    return null;
  }
}

/**
 * Returns a function that shows how much of a large file has been sent or loaded so far, in bytes,
 * or hides it once that's given null.
 */
function createProgress(
  messages: Messages,
  label: string,
  size: number,
): (loaded: number | null) => void {
  let shownPercent: number | null = null;
  return (loaded) => {
    if (size <= PROGRESS_SIZE) {
      return;
    }
    if (loaded === null) {
      if (shownPercent !== null) {
        messages.hideMessage();
      }
      return;
    }
    const percent = Math.min(99, Math.floor((loaded / size) * 100));
    if (percent !== shownPercent) {
      shownPercent = percent;
      messages.showMessage(`${label}, ${percent}%…`);
    }
  };
}
