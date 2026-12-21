import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { join } from "path";

import { isValidRoomName } from "../protocol/messages";
import { createInviteStore, createMapStorage, RelayStorage, RoomStorage } from "../relay/storage";

const WRITE_DELAY = 500;

/** Rooms with changes not yet written, by path, so they can be written before the process exits. */
const pendingWrites = new Map<string, () => void>();

/**
 * Keeps each room's data in a JSON file in a folder, like `.presenter/live/spring-talk.json`, and
 * invites in `.invites.json` there, which no room's name can clash with.
 */
export function createFileRelayStorage(directory: string): RelayStorage {
  return {
    persistent: true,
    invites: createInviteStore(createFileStorage(directory, ".invites")),
    room: (name) => createFileStorage(directory, name),
    rooms: async () => {
      try {
        return readdirSync(directory)
          .filter((file) => file.endsWith(".json"))
          .map((file) => file.slice(0, -".json".length))
          .filter(isValidRoomName);
      } catch {
        return [];
      }
    },
  };
}

/** Keeps data in a JSON file. Writes are batched, and each replaces the file whole. */
function createFileStorage(directory: string, name: string): RoomStorage {
  const path = join(directory, `${name}.json`);
  // An earlier copy of this room may not have written its last changes yet
  pendingWrites.get(path)?.();
  let data: Map<string, unknown> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function cancel(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingWrites.get(path) === write) {
      pendingWrites.delete(path);
    }
  }

  function write(): void {
    cancel();
    if (data === null) {
      return;
    }
    try {
      mkdirSync(directory, { recursive: true });
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify(Object.fromEntries(data)));
      renameSync(temporary, path);
    } catch (error) {
      console.error(`Live relay: couldn't save ${path}:`, error);
    }
  }

  return createMapStorage(
    () => {
      if (data === null) {
        try {
          data = new Map(Object.entries(JSON.parse(readFileSync(path, "utf8"))));
        } catch {
          data = new Map();
        }
      }
      return data;
    },
    () => {
      pendingWrites.set(path, write);
      timer ??= setTimeout(write, WRITE_DELAY);
    },
    () => {
      cancel();
      data = new Map();
      rmSync(path, { force: true });
    },
  );
}

/** Writes every room's unsaved changes now. */
export function flushFileStorage(): void {
  for (const write of Array.from(pendingWrites.values())) {
    write();
  }
}
