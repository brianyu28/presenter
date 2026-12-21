/**
 * @jest-environment node
 */
import { LIVE_PROTOCOL_VERSION, ServerMessage } from "../protocol/messages";
import { LiveRoom, RelayConnection } from "./LiveRoom";
import { DEFAULT_RELAY_LIMITS } from "./Relay";
import { RelayAuth } from "./RelayAuth";
import { createMemoryStorage } from "./storage";

const SECRET = "a-secret-that-is-long-enough";

/** A room with a presenter and one viewer connected, and an open text input. */
async function setUp(storage = createMemoryStorage().room("talk"), now = () => 1000) {
  const connections = new Set<RelayConnection & { messages: ServerMessage[] }>();
  const connect = () => {
    const connection = {
      info: null,
      messages: [] as ServerMessage[],
      send(text: string) {
        this.messages.push(JSON.parse(text));
      },
      close() {
        connections.delete(connection);
      },
    };
    connections.add(connection);
    return connection;
  };
  const room = new LiveRoom({
    name: "talk",
    auth: new RelayAuth({ secret: SECRET }),
    storage,
    limits: DEFAULT_RELAY_LIMITS,
    expireAfter: 60_000,
    connections: () => connections,
    now,
  });
  const presenter = connect();
  await room.handleMessage(
    presenter,
    JSON.stringify({
      type: "join",
      protocol: LIVE_PROTOCOL_VERSION,
      role: "presenter",
      credential: { secret: SECRET },
      maxEntries: 3,
    }),
  );
  await room.handleMessage(
    presenter,
    JSON.stringify({
      type: "audience",
      audience: {
        title: null,
        names: "off",
        inputs: [{ kind: "text", id: "word", prompt: null, allowMultiple: true, maxLength: 40 }],
      },
    }),
  );
  const viewer = connect();
  await room.handleMessage(
    viewer,
    JSON.stringify({
      type: "join",
      protocol: LIVE_PROTOCOL_VERSION,
      role: "viewer",
      participant: "viewer-0001",
    }),
  );
  const respond = (value: string) =>
    room.handleMessage(viewer, JSON.stringify({ type: "respond", input: "word", value }));
  return { room, presenter, viewer, respond, storage };
}

describe("LiveRoom", () => {
  it("deletes cleared responses without reusing their numbers", async () => {
    const { presenter, respond, room, storage } = await setUp();
    await respond("one");
    await respond("two");
    await room.handleMessage(presenter, JSON.stringify({ type: "clear", input: null }));
    expect((await storage.list("log:")).size).toBe(0);

    // A reloaded room carries on numbering after the cleared entries
    const reloaded = await setUp(storage);
    await reloaded.respond("three");
    const entries = Array.from((await storage.list<{ seq: number }>("log:")).values());
    expect(entries.map((entry) => entry.seq)).toEqual([4]);
  });

  it("holds as many entries as the presenter asks for, and clearing makes room", async () => {
    const { presenter, respond, room, viewer } = await setUp();
    for (const word of ["a", "b", "c", "d"]) {
      await respond(word);
    }
    expect(viewer.messages.some((m) => m.type === "error" && m.code === "log-full")).toBe(true);
    expect((await room.summary())?.entries).toBe(3);

    await room.handleMessage(presenter, JSON.stringify({ type: "clear", input: "word" }));
    await respond("e");
    expect((await room.summary())?.responses).toBe(1);
  });

  it("deletes its data once the presenter has been gone long enough", async () => {
    let time = 1000;
    const { presenter, respond, room, storage } = await setUp(undefined, () => time);
    await respond("one");
    expect(await room.expireIfDue()).toBe(false);

    presenter.close();
    room.handleClose(presenter);
    time += 30_000;
    expect(await room.expireIfDue()).toBe(false);
    time += 60_000;
    expect(await room.expireIfDue()).toBe(true);
    expect(await storage.get("meta")).toBeUndefined();
    expect(await room.summary()).toBeNull();
  });
});
