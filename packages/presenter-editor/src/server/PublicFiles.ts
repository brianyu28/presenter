import { randomUUID } from "crypto";
import { createWriteStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "fs";
import type { IncomingMessage } from "http";
import { tmpdir } from "os";
import path from "path";
import { Transform } from "stream";
import { pipeline } from "stream/promises";

import { MAX_UPLOAD_SIZE } from "../shared/protocol";
import { EditorError } from "./EditorError";
import { contains, findFiles } from "./fileSystem";
import { FileChange } from "./SourceEditor";

/** A kind of file that the public folder can have, like images. */
export interface PublicFileKind {
  readonly pattern: RegExp;
  /** Where new files of this kind go in the public folder */
  readonly directory: string;
  /** What to say about a file that isn't of this kind */
  readonly unsupported: string;
}

export const IMAGE_FILES: PublicFileKind = {
  pattern: /\.(avif|gif|jpe?g|png|svg|webp)$/i,
  directory: "",
  unsupported: "This kind of image can't be added.",
};

/** Models that are a single file, which a .gltf usually isn't, since it has others next to it */
export const MODEL_FILES: PublicFileKind = {
  pattern: /\.glb$/i,
  directory: "models",
  unsupported: "Only .glb models can be added here. Convert it to .glb, or add it in code.",
};

export const AUDIO_FILES: PublicFileKind = {
  pattern: /\.(aac|flac|m4a|mp3|oga|ogg|opus|wav|weba)$/i,
  directory: "audio",
  unsupported: "This kind of audio can't be added.",
};

/** A file that code can refer to, and the changes that put it in the public folder if it's new */
interface AddedFile {
  /** Where it is in the public folder, which is how code refers to it */
  readonly path: string;
  readonly changes: FileChange[];
}

/**
 * Copies files into the presentation's public folder, like images, 3D models, and audio. Their
 * contents arrive first, as uploads, and edits that use them then copy them there, so that undoing
 * an edit removes the file too.
 */
export class PublicFiles {
  /** The files that uploads are saved in, by their tokens */
  private readonly uploads = new Map<string, string>();
  private uploadDirectory: string | null = null;

  constructor(private readonly root: string) {}

  get directory(): string {
    return path.join(this.root, "public");
  }

  /** Saves a request's body until an edit uses it, and returns the token that refers to it. */
  async receive(request: IncomingMessage): Promise<string> {
    const tooLarge = new EditorError(
      `Files larger than ${MAX_UPLOAD_SIZE / 1_000_000_000} GB can't be added here. Copy it into the public folder instead.`,
    );
    if (Number(request.headers["content-length"] ?? 0) > MAX_UPLOAD_SIZE) {
      throw tooLarge;
    }
    if (this.uploadDirectory === null) {
      const directory = mkdtempSync(path.join(tmpdir(), "presenter-editor-"));
      process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
      this.uploadDirectory = directory;
    }
    const token = randomUUID();
    const file = path.join(this.uploadDirectory, token);
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        callback(size > MAX_UPLOAD_SIZE ? tooLarge : null, chunk);
      },
    });
    try {
      await pipeline(request, limit, createWriteStream(file));
    } catch (error) {
      rmSync(file, { force: true });
      throw error;
    }
    this.uploads.set(token, file);
    return token;
  }

  /**
   * Makes an edit with a file in the public folder: one that's already there, or an upload, which
   * is copied there unless the same file is there already. The upload is forgotten once the edit
   * succeeds, but kept if it fails, since it can be tried again once the presentation reloads.
   */
  async use<T>(
    name: string,
    upload: string | null,
    kind: PublicFileKind,
    edit: (file: AddedFile) => Promise<T>,
  ): Promise<T> {
    if (!kind.pattern.test(name)) {
      throw new EditorError(kind.unsupported);
    }
    if (upload === null) {
      const file = path.resolve(this.directory, name);
      if (!contains(this.directory, file) || !existsSync(file)) {
        throw new EditorError(`There isn't a file called ${name} in the public folder.`);
      }
      return edit({ path: this.getPath(file), changes: [] });
    }
    const uploaded = this.uploads.get(upload);
    if (uploaded === undefined) {
      throw new EditorError(`${name} wasn't received, so try adding it again.`);
    }
    const result = await edit(this.add(name, readFileSync(uploaded), kind));
    this.uploads.delete(upload);
    rmSync(uploaded, { force: true });
    return result;
  }

  /** Returns where a file goes, which is where it already is if the public folder has it. */
  private add(name: string, contents: Buffer, kind: PublicFileKind): AddedFile {
    const existing = existsSync(this.directory)
      ? findFiles(this.directory).find(
          (file) =>
            kind.pattern.test(file) &&
            statSync(file).size === contents.length &&
            readFileSync(file).equals(contents),
        )
      : undefined;
    if (existing !== undefined) {
      return { path: this.getPath(existing), changes: [] };
    }
    const { ext, name: baseName } = path.parse(path.basename(name).replace(/[^\w.-]+/g, "-"));
    for (let number = 1; ; number++) {
      const suffix = number === 1 ? "" : `-${number}`;
      const file = path.join(this.directory, kind.directory, `${baseName}${suffix}${ext}`);
      if (!existsSync(file)) {
        return { path: this.getPath(file), changes: [{ file, before: null, after: contents }] };
      }
    }
  }

  /** Returns where a file is relative to the public folder, which is how code refers to it. */
  private getPath(file: string): string {
    return path.relative(this.directory, file).split(path.sep).join("/");
  }
}
