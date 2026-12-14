import { createHash } from "crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { homedir } from "os";
import path from "path";

import { SavedConversation, SavedTurn } from "../shared/protocol";

/** The most conversations that are loaded, newest first. */
const MAX_CONVERSATIONS = 50;

/**
 * Keeps conversations with agents for a presentation, in the user's own folder rather than the
 * project's, since they're private and don't belong in its history. Each conversation is a file
 * with a line about it, then a line for each message.
 */
export class ConversationStore {
  readonly directory: string;

  constructor(private readonly root: string) {
    const hash = createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 8);
    this.directory = path.join(
      process.env["XDG_STATE_HOME"] || path.join(homedir(), ".local", "state"),
      "presenter-editor",
      "conversations",
      `${path.basename(root)}-${hash}`,
    );
  }

  getAll(): SavedConversation[] {
    if (!existsSync(this.directory)) {
      return [];
    }
    return readdirSync(this.directory)
      .filter((name) => name.endsWith(".jsonl"))
      .flatMap((name) => {
        try {
          return [parse(readFileSync(path.join(this.directory, name), "utf8"))];
        } catch {
          // A file that's been changed by hand shouldn't stop the others from loading
          return [];
        }
      })
      .sort((a, b) => b.created - a.created)
      .slice(0, MAX_CONVERSATIONS);
  }

  save(conversation: SavedConversation): void {
    if (!/^[\w-]+$/.test(conversation.id)) {
      throw new Error("That isn't a conversation.");
    }
    mkdirSync(this.directory, { recursive: true });
    const { turns, ...header } = conversation;
    // Says where the presentation was, so its conversations can be found again if it moves
    const lines = [{ ...header, root: path.resolve(this.root) }, ...turns].map((line) =>
      JSON.stringify(line),
    );
    writeFileSync(this.getFile(conversation), `${lines.join("\n")}\n`);
  }

  /** Deletes a conversation, and returns what it was, if it was saved. */
  delete(id: string): SavedConversation | null {
    let deleted: SavedConversation | null = null;
    for (const name of existsSync(this.directory) ? readdirSync(this.directory) : []) {
      if (name.endsWith(`-${id}.jsonl`)) {
        const file = path.join(this.directory, name);
        try {
          deleted = parse(readFileSync(file, "utf8"));
        } catch {
          // It's deleted either way
        }
        rmSync(file);
      }
    }
    return deleted;
  }

  /** Names files by date first, so that they're in order. */
  private getFile({ created, id }: SavedConversation): string {
    const date = new Date(created).toISOString().slice(0, 10);
    return path.join(this.directory, `${date}-${id}.jsonl`);
  }
}

function parse(text: string): SavedConversation {
  const [header, ...turns] = text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as unknown);
  const conversation = header as Omit<SavedConversation, "turns">;
  if (typeof conversation?.id !== "string" || typeof conversation.title !== "string") {
    throw new Error("This isn't a conversation.");
  }
  const { id, title, agent, reference, created } = conversation;
  return { id, title, agent, reference, created, turns: turns as SavedTurn[] };
}
