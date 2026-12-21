import { isValidInputId } from "../protocol/inputs";
import { LogEntry, ResponseLog } from "../protocol/log";

/** The highest number an entry can have, so that their keys in storage sort in order. */
const MAX_SEQ = 1e9;

/**
 * Returns a room's log after its presenter gives back entries that the relay lost. Entries that
 * arrived since are kept, and numbered after the ones given back.
 */
export function restoreLog(
  entries: readonly unknown[],
  current: ResponseLog,
  maxEntries: number,
  isSingle: (input: string) => boolean,
): ResponseLog {
  const restored = new ResponseLog(entries.filter(isLogEntry));
  restored.compact(isSingle);
  const offset = restored.lastSeq;
  const kept = restored.entries.slice(0, Math.max(0, maxEntries - current.entries.length));
  return new ResponseLog(
    [...kept, ...current.entries.map((entry) => renumber(entry, offset))],
    offset + current.lastSeq,
  );
}

function renumber(entry: LogEntry, offset: number): LogEntry {
  const seq = entry.seq + offset;
  return entry.kind === "review" || entry.kind === "vote"
    ? { ...entry, seq, entry: entry.entry + offset }
    : { ...entry, seq };
}

function isLogEntry(value: unknown): value is LogEntry {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { seq, time, kind, input, participant, entry, up } = value as Record<string, unknown>;
  if (
    !Number.isSafeInteger(seq) ||
    (seq as number) < 1 ||
    (seq as number) > MAX_SEQ ||
    !Number.isFinite(time)
  ) {
    return false;
  }
  switch (kind) {
    case "response":
      return isValidInputId(input) && typeof participant === "string";
    case "review":
      return Number.isSafeInteger(entry);
    case "vote":
      return (
        Number.isSafeInteger(entry) && typeof participant === "string" && typeof up === "boolean"
      );
    case "clear":
      return input === null || isValidInputId(input);
    default:
      return false;
  }
}
